const { createReadStream } = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Pool } = require("pg");

const publicDirectory = __dirname;
const clientIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedStaticFiles = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/education.html", ["education.html", "text/html; charset=utf-8"]],
    ["/flash.html", ["flash.html", "text/html; charset=utf-8"]],
    ["/script.js", ["script.js", "text/javascript; charset=utf-8"]],
    ["/style.css", ["style.css", "text/css; charset=utf-8"]]
]);
const presetUrlLimit = 50;
const pinnedGameLimit = 100;
const preferenceBodyLimit = 32 * 1024;
const pool = process.env.DATABASE_URL
    ? new Pool({ connectionString: process.env.DATABASE_URL })
    : null;

function isHttpUrl(value) {
    if (typeof value !== "string" || value.length > 2048) {
        return false;
    }

    try {
        return ["http:", "https:"].includes(new URL(value).protocol);
    } catch {
        return false;
    }
}

function normalizePreferences(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }

    const title = typeof value.title === "string" ? value.title.trim().slice(0, 120) : "";
    const iconUrl = value.iconUrl === "" || isHttpUrl(value.iconUrl) ? value.iconUrl : "";
    const iconPresets = Array.isArray(value.iconPresets)
        ? [...new Set(value.iconPresets.filter(isHttpUrl))].slice(0, presetUrlLimit)
        : [];
    const pinnedUrls = Array.isArray(value.pinnedUrls)
        ? [...new Set(value.pinnedUrls.filter((url) => typeof url === "string" && url.length <= 2048))].slice(0, pinnedGameLimit)
        : [];

    return { title, iconUrl, iconPresets, pinnedUrls };
}

function sendJson(response, statusCode, value) {
    response.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
    });
    response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
    let body = "";
    for await (const chunk of request) {
        body += chunk;
        if (Buffer.byteLength(body) > preferenceBodyLimit) {
            const error = new Error("Request body is too large.");
            error.statusCode = 413;
            throw error;
        }
    }

    try {
        return JSON.parse(body);
    } catch {
        const error = new Error("Request body must be valid JSON.");
        error.statusCode = 400;
        throw error;
    }
}

async function handlePreferences(request, response, requestUrl) {
    if (request.method !== "GET" && request.method !== "PUT") {
        response.setHeader("Allow", "GET, PUT");
        sendJson(response, 405, { error: "Method not allowed." });
        return;
    }

    if (!pool) {
        sendJson(response, 200, { enabled: false });
        return;
    }

    if (request.method === "GET") {
        const clientId = requestUrl.searchParams.get("clientId");
        if (!clientIdPattern.test(clientId || "")) {
            sendJson(response, 400, { error: "A valid clientId is required." });
            return;
        }

        const result = await pool.query(
            "SELECT preferences FROM education_preferences WHERE client_id = $1",
            [clientId]
        );
        sendJson(response, 200, { enabled: true, preferences: result.rows[0]?.preferences ?? null });
        return;
    }

    if (request.method === "PUT") {
        const body = await readJsonBody(request);
        const preferences = normalizePreferences(body?.preferences);
        if (!clientIdPattern.test(body?.clientId || "") || !preferences) {
            sendJson(response, 400, { error: "A valid clientId and preferences object are required." });
            return;
        }

        await pool.query(
            `INSERT INTO education_preferences (client_id, preferences)
             VALUES ($1, $2::jsonb)
             ON CONFLICT (client_id) DO UPDATE
             SET preferences = EXCLUDED.preferences, updated_at = NOW()`,
            [body.clientId, JSON.stringify(preferences)]
        );
        sendJson(response, 200, { enabled: true });
        return;
    }

}

async function handleRequest(request, response) {
    const requestUrl = new URL(request.url, "http://localhost");
    if (requestUrl.pathname === "/api/preferences") {
        try {
            await handlePreferences(request, response, requestUrl);
        } catch (error) {
            console.error("Preferences API request failed:", error);
            sendJson(response, error.statusCode || 500, {
                error: error.statusCode ? error.message : "The preferences request failed."
            });
        }
        return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end();
        return;
    }

    const staticFile = allowedStaticFiles.get(requestUrl.pathname);
    if (!staticFile) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
    }

    const filePath = path.join(publicDirectory, staticFile[0]);
    response.writeHead(200, {
        "Content-Type": staticFile[1],
        "X-Content-Type-Options": "nosniff"
    });
    if (request.method === "HEAD") {
        response.end();
        return;
    }

    try {
        await pipeline(createReadStream(filePath), response);
    } catch (error) {
        if (!response.destroyed) {
            console.error("Static file response failed:", error);
            response.destroy(error);
        }
    }
}

async function start() {
    if (pool) {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS education_preferences (
                client_id UUID PRIMARY KEY,
                preferences JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);
    }

    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535.");
    }

    const server = createServer((request, response) => {
        void handleRequest(request, response).catch((error) => {
            console.error("Request failed:", error);
            if (!response.headersSent) {
                sendJson(response, 500, { error: "The request failed." });
            } else {
                response.destroy(error);
            }
        });
    });
    server.listen(port, () => {
        console.log(`BetterHome is listening on port ${port}.`);
        console.log(pool ? "PostgreSQL preferences are enabled." : "DATABASE_URL is unset; preferences use browser storage only.");
    });

    async function shutdown() {
        server.close();
        if (pool) {
            await pool.end();
        }
    }

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

if (require.main === module) {
    start().catch(async (error) => {
        console.error("Could not start BetterHome:", error);
        if (pool) {
            await pool.end();
        }
        process.exitCode = 1;
    });
}

module.exports = { createServer, handleRequest, normalizePreferences };
