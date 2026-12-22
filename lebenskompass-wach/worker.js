// Fragt einmal täglich die Lebenskompass-Datenbank an, damit Supabase (Free Plan) sie nicht wegen
// Inaktivität pausiert. Liest keine Einträge: Ohne Anmeldung gibt die Datenbank nichts heraus.
async function ping(env) {
  const r = await fetch(env.SB_URL + "/rest/v1/journal?select=user_id&limit=1", { headers: { apikey: env.SB_KEY } });
  const body = await r.text();
  console.log("Lebenskompass-DB:", r.status, body.length);
  if (r.status >= 500) throw new Error("Datenbank nicht erreichbar: " + r.status);
}
export default { async scheduled(_event, env) { await ping(env); } };
