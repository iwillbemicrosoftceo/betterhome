const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { after, before, test } = require("node:test");
const { handleRequest, normalizePreferences } = require("../server");

let server;
let origin;

before(async () => {
    server = createServer((request, response) => {
        void handleRequest(request, response);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
});

test("normalizes persisted preferences and rejects unsafe icon URLs", () => {
    assert.deepEqual(normalizePreferences({
        title: "  Study  ",
        iconUrl: "javascript:alert(1)",
        iconPresets: ["https://example.com/icon.png", "https://example.com/icon.png", "file:///etc/passwd"],
        pinnedUrls: ["https://game.example/", 42]
    }), {
        title: "Study",
        iconUrl: "",
        iconPresets: ["https://example.com/icon.png"],
        pinnedUrls: ["https://game.example/"]
    });
});

test("serves the education portal and reports when PostgreSQL is not configured", async () => {
    const pageResponse = await fetch(`${origin}/education.html`);
    assert.equal(pageResponse.status, 200);
    assert.match(await pageResponse.text(), /Quick access to creative learning/);

    const apiResponse = await fetch(`${origin}/api/preferences?clientId=00000000-0000-4000-8000-000000000000`);
    assert.equal(apiResponse.status, 200);
    assert.deepEqual(await apiResponse.json(), { enabled: false });
});

test("does not expose unlisted files through static routes", async () => {
    const response = await fetch(`${origin}/package.json`);
    assert.equal(response.status, 404);
});
