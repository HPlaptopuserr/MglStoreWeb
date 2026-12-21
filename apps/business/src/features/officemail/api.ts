export async function request<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url.replace(/^\/api\//, "/api/officemail/"), {
      ...options,
      headers: { "Content-Type": "application/json", ...options?.headers },
    });
  } catch {
    throw new Error(
      url === "/api/mail/send"
        ? "Илгээсэн эсэхийг баталгаажуулж чадсангүй. Дахин илгээхээс өмнө Илгээсэн хавтсыг шалгана уу."
        : "Системтэй холбогдож чадсангүй. Дахин оролдоно уу.",
    );
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code =
      typeof data === "object" &&
      data !== null &&
      "code" in data &&
      typeof data.code === "string"
        ? data.code
        : "";
    const retry = response.headers.get("Retry-After");
    const retrySeconds = retry
      ? /^\d+$/.test(retry)
        ? Number(retry)
        : Math.max(0, Math.ceil((Date.parse(retry) - Date.now()) / 1000))
      : null;
    const errors: Record<string, string> = {
      USER_NOT_FOUND: "MGL Store-д энэ дугаартай хэрэглэгч олдсонгүй.",
      DIRECTORY_UNAVAILABLE:
        "MGL Store-ийн хайлттай холбогдож чадсангүй. Дахин оролдоно уу.",
      PAYMENT_UNAVAILABLE:
        "Банкны нэхэмжлэл үүсгэж эсвэл шалгаж чадсангүй. Админтай холбогдоно уу.",
      PAYMENT_CONFLICT:
        "Энэ төлбөрийн баримт өмнө бүртгэгдсэн эсвэл мэдээлэл өөрчлөгдсөн байна.",
      SUBSCRIPTION_REQUIRED:
        "Сарын төлбөрийн 7 хоногийн хугацаа дууссан тул илгээх эрх хаагдсан. Төлбөр хэсгээс сунгана уу. Унших, хүлээн авах боломж хэвээр.",
      INVALID_CREDENTIALS: "Утасны дугаар эсвэл нууц үг буруу байна.",
      MGL_AUTH_UNAVAILABLE:
        "MGL нэвтрэх үйлчилгээтэй холбогдож чадсангүй. Дараа дахин оролдоно уу.",
      MGL_IDENTITY_MISMATCH:
        "MGL бүртгэлийн мэдээлэл таарахгүй байна. Админтай холбогдоно уу.",
      MGL_ACCOUNT_DISABLED:
        "MGL бүртгэл идэвхгүй байна. Админтай холбогдоно уу.",
      OFFICE_ACCOUNT_DISABLED:
        "Оффис мэйлийн эрх идэвхгүй байна. Админтай холбогдоно уу.",
      IDENTITY_CONFLICT:
        "Бүртгэлийн мэдээлэл зөрж байна. Админтай холбогдоно уу.",
      RATE_LIMITED:
        retrySeconds !== null && Number.isFinite(retrySeconds)
          ? `Хэт олон оролдлого хийлээ. ${retrySeconds} секундын дараа дахин оролдоно уу.`
          : "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.",
      SETUP_REQUIRED: "Эхлээд админ тохируулах шаардлагатай.",
      MAIL_NOT_CONFIGURED:
        "Имэйл үйлчилгээ холбогдоогүй байна. Админтай холбогдоно уу.",
      MAIL_SEND_UNKNOWN:
        "Илгээсэн эсэхийг баталгаажуулж чадсангүй. Дахин илгээхээс өмнө Илгээсэн хавтсыг шалгана уу.",
      MAILBOX_REQUIRED:
        "Танд имэйл хаяг оноогоогүй байна. Админтай холбогдоно уу.",
      NEW_PASSWORD_REQUIRED: "Идэвхжүүлэхийн тулд шинэ нууц үг оруулна уу.",
      INVALID_INPUT: "Оруулсан мэдээллээ шалгана уу.",
      PHONE_EXISTS: "Энэ утасны дугаар бүртгэлтэй байна.",
      MAILBOX_NOT_READY: "Шуудангийн хайрцаг сервер дээр бэлэн болоогүй байна.",
      MAIL_RECIPIENT_REJECTED: "Захидал хүрсэнгүй. Сервер хүлээн авагчийн хаягийг татгалзлаа. Хаягаа шалгана уу.",
      MAILBOX_PROVISIONING: "Хайрцаг үүсгэж байна. Түр хүлээгээд шинэчилнэ үү.",
      MAILBOX_SECRET_UNAVAILABLE:
        "Хайрцгийн холболтын түлхүүрийг шалгах шаардлагатай. Админтай холбогдоно уу.",
      MAILBOX_VERIFICATION_FAILED:
        "Сервер дээрх хайрцгийн мэдээлэл таарахгүй байна.",
      MAIL_DOMAIN_NOT_CONFIGURED:
        "Энэ домэйн mail server дээр тохируулагдаагүй байна.",
      MAILBOX_ASSIGNED: "Энэ имэйл хаяг өөр хэрэглэгчид оноогдсон байна.",
      INCOMPLETE_MAILBOX: "Имэйл хаягаа бүтнээр нь оруулна уу.",
      INVALID_SETUP_TOKEN: "Тохиргооны түлхүүр буруу байна.",
      BOOTSTRAP_COMPLETE: "Админ бүртгэл аль хэдийн үүссэн байна.",
      BOOTSTRAP_UNAVAILABLE: "Админ тохируулах боломжгүй байна.",
      AUTH_REQUIRED: "Дахин нэвтэрнэ үү.",
      ADMIN_REQUIRED: "Админы эрх шаардлагатай.",
      CANNOT_REMOVE_SELF: "Өөрийн админ бүртгэлийг хасах боломжгүй.",
      UPDATE_CONFLICT: "Бүртгэл өөрчлөгдсөн эсвэл сүүлийн админы эрхийг өөрчлөх гэж байна. Жагсаалтаа шинэчилнэ үү.",
      MESSAGE_NOT_FOUND: "Захидал олдсонгүй.",
      PROVIDER_UNAVAILABLE: "Имэйл үйлчилгээтэй холбогдож чадсангүй.",
      PROVIDER_AUTH_UNAVAILABLE:
        "Имэйл үйлчилгээний нэвтрэлтийг шалгах шаардлагатай. Админтай холбогдоно уу.",
      PROVIDER_RATE_LIMITED:
        "Имэйл үйлчилгээний хүсэлтийн хязгаарт хүрлээ. Түр хүлээгээд дахин оролдоно уу.",
      PROVIDER_REQUEST_FAILED: "Имэйл үйлчилгээ хүсэлтийг гүйцэтгэж чадсангүй.",
      PROVIDER_RESPONSE_INVALID: "Имэйл үйлчилгээний хариуг уншиж чадсангүй.",
    };
    throw new Error(
      errors[code] || "Үйлдлийг гүйцэтгэж чадсангүй. Дахин оролдоно уу.",
    );
  }
  return data as T;
}
