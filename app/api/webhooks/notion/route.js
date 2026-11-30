import { createHmac, timingSafeEqual } from "node:crypto";
import { syncBookingMinimalSchedules, syncAppointmentWarnings } from "../../../../lib/notion";

export const dynamic = "force-dynamic";

function validSignature(body, signature, verificationToken) {
  if (!signature || !verificationToken) return false;
  const expected = "sha256=" + createHmac("sha256", verificationToken).update(body).digest("hex");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export async function POST(request) {
  const body = await request.text();
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const verificationToken = process.env.NOTION_WEBHOOK_VERIFICATION_TOKEN;
  const signature = request.headers.get("x-notion-signature");
  if (!validSignature(body, signature, verificationToken)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (![ "page.created", "page.properties_updated" ].includes(event.type) || event.entity?.type !== "page") {
    return Response.json({ ok: true, ignored: true });
  }

  // 我們自己建立／更新極簡排程時，Notion 也會再送一個 webhook。
  // 若繼續處理 bot 事件，極簡排程的關聯欄位會反向更新預約訂單，形成
  // webhook → 寫入 Notion → webhook 的循環，最後讓 Notion 因高錯誤率暫停訂閱。
  if (event.authors?.some((author) => author?.type === "bot")) {
    return Response.json({ ok: true, ignored: "bot_authored_event" });
  }

  try {
    const result = await syncBookingMinimalSchedules(event.entity.id);
    const appointmentWarnings = await syncAppointmentWarnings();
    return Response.json({ ok: true, result, appointmentWarnings });
  } catch (error) {
    console.error("Notion webhook sync failed", error);
    return Response.json({ error: "Sync failed" }, { status: 500 });
  }
}
