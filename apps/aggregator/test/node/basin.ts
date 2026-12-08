import { http, HttpResponse } from "msw";

/**
 * GUILD_CREATE を読む Basin SQL の query にだけ、guildCreates を受けた時刻の順の行として返す handler を作る。
 * ほかの query は次の handler に回す。
 */
// 各 spec の handler は query を見ずに PRESENCE_UPDATE の行を返すので、この handler を先に置いて振り分ける。
export const guildCreatesHandler = (guildCreates: { receivedAt: string; presences: unknown[] }[]) =>
  http.post("https://api.sql.cloudflarestorage.com/*", async ({ request }) => {
    const query = await request.clone().text();

    if (!query.includes("'GUILD_CREATE'")) {
      return undefined;
    }
    // Basin SQL は json_get_json の値を文字列で返す。
    return HttpResponse.json({
      success: true,
      errors: [],
      result: {
        rows: guildCreates.map((guildCreate, index) => ({
          received_at: guildCreate.receivedAt,
          session_id: "reconnected",
          seq: index,
          presences: JSON.stringify(guildCreate.presences),
        })),
      },
    });
  });
