// Resolves a Roblox username to its userId so the web dashboard can sign in
// with a username only (the websocket authorizes developers by userId).
// Kept server side because users.roblox.com does not send CORS headers.

function json(body, status, cache) {
    return new Response(JSON.stringify(body), {
        status: status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": cache || "no-store",
            "Access-Control-Allow-Origin": "*"
        }
    });
}

// Pages Functions receive a context object ({ request, env, params, ... }),
// not the request itself.
export async function onRequestGet(context) {
    const request = context && context.request;
    const url = request && typeof request.url === "string" ? request.url : "";
    if (!/^https?:\/\//.test(url)) {
        return json({ error: "username parameter is required" }, 400);
    }
    const username = new URL(url).searchParams.get("username");

    if (typeof username !== "string") {
        return json({ error: "username parameter is required" }, 400);
    }

    const trimmed = username.trim();
    if (trimmed.length < 3 || trimmed.length > 30 || !/^[A-Za-z0-9_]+$/.test(trimmed)) {
        return json({ error: "that does not look like a Roblox username" }, 400);
    }

    try {
        const response = await fetch("https://users.roblox.com/v1/usernames/users", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "User-Agent": "CPanel-Pages/1.0"
            },
            body: JSON.stringify({ usernames: [trimmed], excludeBannedUsers: false })
        });

        if (!response.ok) {
            return json({ error: "Roblox username lookup is unavailable right now" }, 502);
        }

        const payload = await response.json();
        const user = payload && Array.isArray(payload.data) ? payload.data[0] : null;

        if (!user || typeof user.id !== "number") {
            return json({ error: "no Roblox account with that username" }, 404);
        }

        return json({
            userId: user.id,
            username: user.name,
            displayName: typeof user.displayName === "string" ? user.displayName : user.name
        }, 200, "public, max-age=300");
    } catch {
        return json({ error: "Roblox username lookup is unavailable right now" }, 502);
    }
}
