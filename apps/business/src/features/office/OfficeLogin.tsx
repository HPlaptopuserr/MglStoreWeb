"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { PasswordInput } from "@/shared/ui/forms/PasswordInput";
import { errorText, jsonBody, officeRequest } from "./api";
import "./office.css";
export function OfficeLogin() {
  const router = useRouter();
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await officeRequest(
        "/api/office-session",
        jsonBody("POST", {
          email: form.get("email"),
          password: form.get("password"),
        }),
      );
      router.replace("/office");
      router.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="office office-login">
      <section className="office-login-story">
        <Link href="/">MGL Business ↗</Link>
        <p className="office-kicker">АЖЛЫН ОРЧИН</p>
        <h1>
          Багийн ажил.
          <br />
          Нэг орчинд.
        </h1>
        <p>
          Ажил үүсгэх, гүйцэтгэх, хянах. Эзэмшигчид бизнесийнхээ төлөвлөгөө,
          бодит үр дүнг эндээс харна.
        </p>
        <p>
          Таны одоогийн MGL Business бүртгэл, байгууллага, ажилтай шууд
          холбоотой.
        </p>
      </section>
      <section className="office-login-form">
        <form onSubmit={submit}>
          <h2>Тавтай морил</h2>
          <p>Аппад ашигладаг бүртгэлээрээ нэвтэрнэ үү.</p>
          {error && (
            <p className="office-error" role="alert">
              {error}
            </p>
          )}
          <fieldset disabled={pending}>
            <label>
              Имэйл эсвэл утас
              <input
                name="email"
                autoComplete="username"
                maxLength={254}
                required
              />
            </label>
            <label htmlFor="office-password">Нууц үг</label>
            <PasswordInput
              id="office-password"
              name="password"
              autoComplete="current-password"
              required
              maxLength={1024}
            />
            <button className="office-primary">
              {pending ? "Нэвтэрч байна…" : "Нэвтрэх"}
            </button>
          </fieldset>
          <Link href="/account/password?context=workforce">
            Нууц үгээ мартсан уу?
          </Link>
          <Link href="/">Танилцуулга руу буцах</Link>
        </form>
      </section>
    </main>
  );
}
