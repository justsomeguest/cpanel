export async function onRequestGet() {
    return new Response(JSON.stringify({ ok: true, at: Date.now() }), {
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}
