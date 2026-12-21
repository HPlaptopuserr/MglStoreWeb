import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging, type MulticastMessage } from "firebase-admin/messaging";
import { prisma, type ChatApp } from "@mgl/database";

type ChatPush = {
  app: ChatApp;
  senderId: string;
  senderName: string;
  conversationId: string;
  conversationName: string;
  messageId: string;
  messageType: string;
  content: string;
  isCall: boolean;
  isGroup?: boolean;
};

type UserPush = {
  userIds: string[];
  title: string;
  body: string;
  data: Record<string, string>;
};

let missingFirebaseConfigurationLogged = false;

function initializeFirebase(): boolean {
  if (getApps().length > 0) return true;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    if (!missingFirebaseConfigurationLogged) {
      console.warn(
        "[push] FIREBASE_SERVICE_ACCOUNT_JSON тохируулаагүй тул device push алгасагдлаа",
      );
      missingFirebaseConfigurationLogged = true;
    }
    return false;
  }
  try {
    initializeApp({ credential: cert(JSON.parse(raw)) });
    return true;
  } catch {
    console.error("[push] Firebase Admin initialization failed");
    return false;
  }
}

type AlertPayload = Omit<MulticastMessage, "tokens">;

export function alertPayload(
  title: string,
  body: string,
  data: Record<string, string>,
  channelId: string,
): AlertPayload {
  return {
    notification: { title: [...title].slice(0, 100).join(""), body: [...body].slice(0, 240).join("") },
    data,
    apns: {
      headers: { "apns-push-type": "alert", "apns-priority": "10" },
      payload: { aps: { sound: "default", ...(data.conversationId ? { threadId: data.conversationId } : {}) } },
    },
    android: {
      priority: "high",
      notification: { channelId, sound: "default", priority: "high", visibility: "public" },
    },
  };
}

type Registration = { token: string; userId: string };

async function deliverAlerts(registrations: Registration[], payload: AlertPayload): Promise<number> {
  if (registrations.length === 0 || !initializeFirebase()) return 0;
  let accepted = 0;
  for (let start = 0; start < registrations.length; start += 500) {
    const batch = registrations.slice(start, start + 500);
    const result = await getMessaging().sendEach(batch.map(({ token, userId }) => ({
      ...payload, token, data: { ...payload.data, recipientUserId: userId },
    })));
    accepted += result.successCount;
    const expired: string[] = [];
    const errors = new Map<string, number>();
    result.responses.forEach((item, index) => {
      if (item.success) return;
      const code = item.error?.code ?? "messaging/unknown-error";
      errors.set(code, (errors.get(code) ?? 0) + 1);
      if (code === "messaging/registration-token-not-registered" ||
          code === "messaging/invalid-registration-token") {
        expired.push(batch[index].token);
      }
    });
    if (errors.size) {
      console.warn("[push] Firebase delivery errors", Object.fromEntries(errors));
    }
    if (expired.length) {
      await prisma.pushToken.deleteMany({ where: { token: { in: expired } } });
    }
  }
  return accepted;
}

export function sendDeviceNotificationTest(device: Registration): Promise<number> {
  const payload = alertPayload("MGL Business", "Мэдэгдлийн шалгалт",
    { type: "notification_test", app: "BUSINESS" }, "ceo_service");
  return deliverAlerts([device], payload);
}

export async function sendChatPush(input: ChatPush): Promise<void> {
  if (!initializeFirebase()) return;

  const recipients = await prisma.conversationParticipant.findMany({
    where: {
      conversationId: input.conversationId,
      userId: { not: input.senderId },
      status: "ACCEPTED",
    },
    select: { userId: true },
  });
  if (recipients.length === 0) return;

  const registrations = await prisma.pushToken.findMany({
    where: {
      app: input.app,
      platform: { notIn: ["ios_voip", "ios_voip_sandbox"] },
      userId: { in: recipients.map((item) => item.userId) },
    },
    select: { token: true, userId: true },
  });
  if (registrations.length === 0) return;

  const title = input.isCall
    ? `${input.senderName} залгаж байна`
    : input.conversationName;
  const body = input.isCall
    ? "Incoming дуудлага"
    : input.messageType === "VOICE"
      ? "🎤 Дуут мессеж"
      : input.messageType === "IMAGE"
        ? "📷 Зураг"
        : input.messageType === "FILE"
          ? "📎 Файл"
          : input.content;

  const data = {
    type: input.isCall ? "incoming_call" : "chat_message",
    app: input.app,
    conversationId: input.conversationId,
    conversationName: [...input.conversationName].slice(0, 100).join(""),
    senderName: [...input.senderName].slice(0, 100).join(""),
    senderId: input.senderId,
    ...(input.isGroup === undefined ? {} : { isGroup: String(input.isGroup) }),
    messageId: input.messageId,
  };
  const channelId = input.isCall ? "incoming_calls" : "chat_messages_high_v2";
  await deliverAlerts(registrations, alertPayload(title, body, data, channelId));
}

export async function sendPushToUsers(input: UserPush): Promise<number> {
  if (!initializeFirebase() || input.userIds.length === 0) return 0;

  const registrations = await prisma.pushToken.findMany({
    where: { userId: { in: Array.from(new Set(input.userIds)) }, platform: { notIn: ["ios_voip", "ios_voip_sandbox"] } },
    select: { token: true, userId: true },
  });
  if (registrations.length === 0) return 0;

  const payload = alertPayload(input.title, input.body, input.data, "ceo_service");
  return deliverAlerts(registrations, payload);
}
