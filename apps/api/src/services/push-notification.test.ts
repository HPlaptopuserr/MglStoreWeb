import assert from "node:assert/strict";
import test from "node:test";
import { alertPayload } from "./push-notification.service";

test("chat is a visible, audible APNs alert and groups only its own conversation", () => {
  const data = { type: "chat_message", conversationId: "room-1" };
  const message = alertPayload("Баг", "Сайн уу", data, "chat_messages_high_v2");
  assert.deepEqual(message.apns?.headers, { "apns-push-type": "alert", "apns-priority": "10" });
  assert.deepEqual(message.apns?.payload?.aps, { sound: "default", threadId: "room-1" });
  assert.deepEqual(message.notification, { title: "Баг", body: "Сайн уу" });
  assert.deepEqual(message.data, data);
  assert.equal(message.android?.notification?.channelId, "chat_messages_high_v2");
  assert.equal(alertPayload("a", "b", {}, "ceo_service").apns?.payload?.aps.threadId, undefined);
});
