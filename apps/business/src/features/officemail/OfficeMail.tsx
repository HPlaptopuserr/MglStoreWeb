"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ChevronLeft,
  Check,
  ChevronDown,
  FileText,
  Inbox,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  Plus,
  Search,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";

import type {
  User,
  MailMessage,
  MailMessageDetail,
  MailFolder as Folder,
  SessionResponse as Session,
} from "./contracts";
import { formatMessageDate, MessageContent } from "./message-content";

type Message = MailMessage & { body?: string };
const folders: { id: Folder; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "Ирсэн", icon: Inbox },
  { id: "sent", label: "Илгээсэн", icon: Send },
  { id: "drafts", label: "Ноорог", icon: FileText },
  { id: "trash", label: "Устгасан", icon: Trash2 },
];
async function request<T>(url: string, options?: RequestInit): Promise<T> {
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
function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className={`brand ${light ? "brand-light" : ""}`}>
      <span className="brand-mark">
        <Mail size={21} strokeWidth={2.2} />
      </span>
      <span>
        <b>MGL</b>
        <small>OFFICE MAIL</small>
      </span>
    </div>
  );
}
function initial(name?: string | null) {
  return (name || "M").trim().slice(0, 1).toUpperCase();
}

export default function OfficeMail() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState<Folder>("inbox");
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<Message | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [mailError, setMailError] = useState("");
  const [loadingMail, setLoadingMail] = useState(false);
  const [search, setSearch] = useState("");
  const [mailRevision, setMailRevision] = useState(0);
  const [compose, setCompose] = useState(false);
  const [replyTo, setReplyTo] = useState("");
  const [replySubject, setReplySubject] = useState("");
  const [composeError, setComposeError] = useState("");
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [adminError, setAdminError] = useState("");
  const [editing, setEditing] = useState<User | null>(null);
  const [logoutError, setLogoutError] = useState("");

  async function logout() {
    setLogoutError("");
    setBusy(true);
    try {
      await request("/api/auth/logout", { method: "POST" });
      setSession(null);
      setAdmin(false);
      setUsers([]);
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Гарч чадсангүй. Дахин оролдоно уу.");
    } finally {
      setBusy(false);
    }
  }

  const loadSession = useCallback(async () => {
    try {
      setSession(await request<Session>("/api/session"));
    } catch {
      setAuthError("Системтэй холбогдож чадсангүй. Дахин оролдоно уу.");
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    request<Session>("/api/session")
      .then((data) => {
        if (active) setSession(data);
      })
      .catch(() => {
        if (active)
          setAuthError("Системтэй холбогдож чадсангүй. Дахин оролдоно уу.");
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!session?.user || !session.mailReady || admin) return;
    let active = true;
    listRequest.current++;
    const timer = window.setTimeout(() => {
      setLoadingMail(true);
      setMailError("");
      request<{ messages: Message[]; nextCursor: string | null }>(
        `/api/mail/messages?folder=${folder}&search=${encodeURIComponent(search)}`,
      )
        .then((data) => {
          if (active) {
            setMessages(data.messages || []);
            setNextCursor(data.nextCursor);
          }
        })
        .catch((error) => {
          if (active) {
            setMessages([]);
            setMailError(
              error instanceof Error
                ? error.message
                : "Шууданг ачаалж чадсангүй.",
            );
          }
        })
        .finally(() => {
          if (active) setLoadingMail(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [session, folder, search, admin, mailRevision]);
  useEffect(() => {
    if (!compose && !editing) return;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const dialog = dialogRef.current;
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ) || [],
      );
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) {
        setCompose(false);
        setEditing(null);
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) {
        event.preventDefault();
        return;
      }
      const first = elements[0],
        last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [compose, editing]);
  async function auth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setAuthError("");
    const form = new FormData(event.currentTarget);
    try {
      await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          phone: form.get("phone"),
          password: form.get("password"),
        }),
      });
      await loadSession();
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Нэвтэрч чадсангүй.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function openMessage(message: Message) {
    const id = ++detailRequest.current;
    setSelected(message);
    setDetailLoading(true);
    setDetailError("");
    try {
      const detail = await request<{ message: MailMessageDetail }>(
        `/api/mail/messages/${encodeURIComponent(message.id)}`,
      );
      if (id === detailRequest.current) setSelected(detail.message);
    } catch (error) {
      if (id === detailRequest.current)
        setDetailError(
          error instanceof Error ? error.message : "Захидлыг нээж чадсангүй.",
        );
    } finally {
      if (id === detailRequest.current) setDetailLoading(false);
    }
  }
  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const requestId = listRequest.current;
    const cursor = nextCursor;
    const currentFolder = folder;
    const currentSearch = search;
    setLoadingMore(true);
    try {
      const data = await request<{
        messages: Message[];
        nextCursor: string | null;
      }>(
        `/api/mail/messages?folder=${currentFolder}&search=${encodeURIComponent(currentSearch)}&cursor=${encodeURIComponent(cursor)}`,
      );
      if (requestId === listRequest.current) {
        setMessages((previous) => [...previous, ...data.messages]);
        setNextCursor(data.nextCursor);
      }
    } catch (error) {
      if (requestId === listRequest.current)
        setMailError(
          error instanceof Error ? error.message : "Шууданг ачаалж чадсангүй.",
        );
    } finally {
      setLoadingMore(false);
    }
  }
  async function loadUsers() {
    setAdmin(true);
    setMenu(false);
    setAdminError("");
    try {
      const result = await request<{ users: User[] }>("/api/admin/users");
      setUsers(result.users);
    } catch (error) {
      setAdminError(
        error instanceof Error
          ? error.message
          : "Хэрэглэгчдийг ачаалж чадсангүй.",
      );
    }
  }
  async function provisionUser(person: User) {
    if (busy) return;
    setBusy(true);
    setAdminError("");
    try {
      await request(
        `/api/admin/users/${encodeURIComponent(person.id)}/provision`,
        { method: "POST" },
      );
      await loadUsers();
      await loadSession();
      setNotice("Шуудангийн хайрцаг үүслээ.");
    } catch (error) {
      setAdminError(
        error instanceof Error
          ? error.message
          : "Шуудангийн хайрцгийг үүсгэж чадсангүй.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    setBusy(true);
    setAdminError("");
    const form = new FormData(event.currentTarget);
    try {
      await request("/api/admin/users", {
        method: "PATCH",
        body: JSON.stringify({
          id: editing.id,
          localPart: String(form.get("email") || "").split("@")[0] || null,
          domain: String(form.get("email") || "").split("@")[1] || null,
          status: form.get("status"),
          role: form.get("role"),
        }),
      });
      setEditing(null);
      await loadUsers();
      setNotice("Хэрэглэгчийн мэдээллийг хадгаллаа.");
    } catch (error) {
      setAdminError(
        error instanceof Error ? error.message : "Хадгалж чадсангүй.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function sendMail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setComposeError("");
    const form = new FormData(event.currentTarget);
    try {
      await request("/api/mail/send", {
        method: "POST",
        body: JSON.stringify({
          to: [form.get("to")],
          subject: form.get("subject"),
          body: form.get("body"),
        }),
      });
      setCompose(false);
      setNotice("Захидлыг илгээхээр хүлээн авлаа.");
    } catch (error) {
      setComposeError(
        error instanceof Error ? error.message : "Илгээж чадсангүй.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (checking)
    return (
      <div className="loading-page">
        <Brand />
        <p>Түр хүлээнэ үү...</p>
      </div>
    );
  if (!session?.user)
    return (
      <main className="auth-shell">
        <section className="auth-visual">
          <Brand light />
          <div className="visual-content">
            <div className="eyebrow">
              <span /> ТАНЫ АЖЛЫН ОРОН ЗАЙ
            </div>
            <h1>
              Харилцаагаа
              <br />
              <em>илүү хялбараар.</em>
            </h1>
            <p>
              Байгууллагынхаа бүхий л харилцааг нэг дороос, итгэлтэй удирдаарай.
            </p>
            <div className="visual-art" aria-hidden="true">
              <div className="art-orbit orbit-one" />
              <div className="art-orbit orbit-two" />
              <div className="art-card art-back">
                <span />
                <span />
                <span />
              </div>
              <div className="art-card art-front">
                <div className="art-card-top">
                  <div className="art-avatar">M</div>
                  <div>
                    <i />
                    <i />
                  </div>
                  <div className="art-check">
                    <Check size={13} />
                  </div>
                </div>
                <div className="art-line long" />
                <div className="art-line" />
                <div className="art-line short" />
                <div className="art-footer">
                  <span />
                  <span />
                </div>
              </div>
              <div className="art-mail">
                <Mail size={27} />
              </div>
              <div className="art-spark">
                <Sparkles size={18} />
              </div>
            </div>
          </div>
          <div className="visual-bottom">
            <span>НЭГ БАГ. НЭГ ХОЛБОО.</span>
            <span>© MGL OFFICE</span>
          </div>
        </section>
        <section className="auth-main">
          <div className="mobile-brand">
            <Brand />
          </div>
          <div className="auth-content">
            <div className="auth-icon">
              <LockKeyhole size={21} />
            </div>
            <div className="form-kicker">MGL OFFICE MAIL-Д ТАВТАЙ МОРИЛ</div>
            <h2>Ажилдаа тавтай морил.</h2>
            <p className="form-subtitle">
              MGL бүртгэлийн утасны дугаар, нууц үгээрээ нэвтэрнэ үү.
            </p>
            <form onSubmit={auth} className="auth-form">
              <label>
                Утасны дугаар
                <input
                  name="phone"
                  type="tel"
                  placeholder="Утасны дугаараа оруулна уу"
                  required
                  autoComplete="tel"
                />
              </label>
              <label>
                Нууц үг
                <input
                  name="password"
                  type="password"
                  placeholder="MGL бүртгэлийн нууц үг"
                  required
                  autoComplete="current-password"
                />
              </label>
              {authError && (
                <p className="error" role="alert">
                  {authError}
                </p>
              )}
              <button className="primary full" disabled={busy}>
                {busy ? "Түр хүлээнэ үү..." : "Нэвтрэх"}
              </button>
            </form>
            <div className="auth-links">
              <a href="https://mglstore.mn/login">MGL бүртгэл</a>
              <a href="https://mglbusiness.mn/account/password?context=workforce">
                Нууц үгээ мартсан уу?
              </a>
            </div>
            <div className="auth-help">
              <ShieldCheck size={17} />
              <span>Аюулгүй, байгууллагын дотоод орчин</span>
            </div>
          </div>
          <div className="auth-footer">
            <span>© {new Date().getFullYear()} MGL Office Mail</span>
            <span>Тусламж хэрэгтэй бол админтайгаа холбогдоно уу</span>
          </div>
        </section>
      </main>
    );
  const user = session.user;
  if (user.status === "pending")
    return (
      <main className="loading-page">
        <Brand />
        <h2>Бүртгэлийн хүсэлт хүлээгдэж байна</h2>
        <p>{user.name} · {user.phone}</p>
        <p>MGL бүртгэл баталгаажсан. Оффис мэйлийн эрхийг админ онооно.</p>
        {logoutError && <p className="error" role="alert">{logoutError}</p>}
        <button className="secondary" disabled={busy} onClick={loadSession}>
          Эрхийг дахин шалгах
        </button>
        <button
          className="secondary"
          disabled={busy}
          onClick={logout}
        >
          Гарах
        </button>
      </main>
    );
  return (
    <main className="workspace">
      <aside className={`sidebar ${menu ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand">
          <Brand light />
          <button
            className="icon-button mobile-close"
            aria-label="Цэс хаах"
            onClick={() => setMenu(false)}
          >
            <X size={20} />
          </button>
        </div>
        <button
          className="compose-button"
          onClick={() => {
            setReplyTo("");
            setReplySubject("");
            setCompose(true);
            setMenu(false);
          }}
        >
          <Plus size={19} /> Шинэ захидал
        </button>
        <div className="nav-label">ШУУДАНГИЙН ХАЙРЦАГ</div>
        <nav aria-label="Шуудангийн хавтас">
          {folders.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${!admin && folder === item.id ? "active" : ""}`}
              onClick={() => {
                setFolder(item.id);
                detailRequest.current++;
                setSelected(null);
                setAdmin(false);
                setMenu(false);
              }}
            >
              <item.icon size={18} />
              {item.label}
              {item.id === "inbox" && (
                <ChevronDown className="nav-chevron" size={15} />
              )}
            </button>
          ))}
        </nav>
        {user.role === "admin" && (
          <>
            <div className="nav-label manage-label">УДИРДЛАГА</div>
            <button
              className={`nav-item ${admin ? "active" : ""}`}
              onClick={() => void loadUsers()}
            >
              <Users size={18} /> Хэрэглэгчид
            </button>
          </>
        )}
        <div className="sidebar-bottom">
          <div className="sidebar-status">
            <span
              className={
                session.mailConfigured ? "status-dot" : "status-dot muted"
              }
            />
            <div>
              <b>
                {session.mailReady
                  ? "Шуудангийн хайрцаг бэлэн"
                  : session.mailConfigured
                  ? "Тохиргоо бүртгэгдсэн"
                  : "Шуудан холбогдоогүй"}
              </b>
              <small>
                {session.mailReady
                  ? "Захидал илгээж, хүлээн авах"
                  : session.mailConfigured
                  ? "Хайрцгийг идэвхжүүлнэ үү"
                  : "Админтай холбогдоно уу"}
              </small>
            </div>
          </div>
          <div className="sidebar-profile">
            <span className="avatar">{initial(user.name)}</span>
            <div>
              <b>{user.name}</b>
              <small>{user.email || user.phone}</small>
            </div>
            <button
              className="icon-button"
              aria-label="Гарах"
              title="Гарах"
              disabled={busy}
              onClick={logout}
            >
              <LogOut size={17} />
            </button>
            {logoutError && <p className="error" role="alert">{logoutError}</p>}
          </div>
        </div>
      </aside>
      {menu && (
        <button
          className="menu-overlay"
          aria-label="Цэс хаах"
          onClick={() => setMenu(false)}
        />
      )}
      <section className="workspace-main">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Цэс нээх"
            onClick={() => setMenu(true)}
          >
            <Menu size={21} />
          </button>
          <label className="search top-search">
            <Search size={20} />
            <span className="sr-only">Шуудан хайх</span>
            <input
              placeholder="Шуудан хайх"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="top-actions">
            <span className="top-date">MGL OFFICE MAIL</span>
            <span className="top-divider" />
            <span className="avatar small">{initial(user.name)}</span>
            <span className="top-name">{user.name}</span>
          </div>
        </header>
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button onClick={() => setNotice("")} aria-label="Мэдэгдэл хаах">
              <X size={16} />
            </button>
          </div>
        )}
        {admin ? (
          <section className="admin-content">
            <div className="section-heading">
              <div>
                <div className="section-kicker">БАЙГУУЛЛАГА</div>
                <h1>Хэрэглэгчид</h1>
                <p>Бүртгэлийн хүсэлт болон шуудангийн эрхийг удирдах.</p>
              </div>
              <div className="count-badge">{users.length} хэрэглэгч</div>
            </div>
            {adminError && (
              <p className="error" role="alert">
                {adminError}
              </p>
            )}
            <div className="admin-table">
              <div className="table-head">
                <span>ХЭРЭГЛЭГЧ</span>
                <span>ИМЭЙЛ ХАЯГ</span>
                <span>ЭРХ</span>
                <span>ТӨЛӨВ</span>
                <span />
              </div>
              {users.length === 0 ? (
                <div className="table-empty">Хэрэглэгч олдсонгүй.</div>
              ) : (
                users.map((person) => (
                  <div className="table-row" key={person.id}>
                    <div className="person">
                      <span className="avatar small">
                        {initial(person.name)}
                      </span>
                      <div>
                        <b>{person.name}</b>
                        <small>{person.phone}</small>
                      </div>
                    </div>
                    <span>
                      {person.email || "Оноогоогүй"}
                      <small className="mailbox-state">
                        {person.mailboxStatus === "ready"
                          ? "Хайрцаг бэлэн"
                          : person.mailboxStatus === "provisioning"
                            ? "Үүсгэж байна"
                            : person.mailboxStatus === "error"
                              ? "Үүсгэхэд алдаа гарсан"
                              : "Хайрцаг үүсгээгүй"}
                      </small>
                    </span>
                    <span>
                      {person.role === "admin" ? "Админ" : "Хэрэглэгч"}
                    </span>
                    <span>
                      <i
                        className={`pill ${person.status === "active" ? "pill-active" : ""}`}
                      >
                        {person.status === "active"
                          ? "Идэвхтэй"
                          : person.status === "pending"
                            ? "Хүлээгдэж буй"
                            : "Идэвхгүй"}
                      </i>
                    </span>
                    <div>
                      <button
                        className="text-button"
                        onClick={() => setEditing(person)}
                      >
                        Засах
                      </button>
                      {person.email &&
                        person.status === "active" &&
                        person.mailboxStatus !== "ready" && (
                          <button
                            className="text-button"
                            disabled={busy || !session.mailConfigured}
                            onClick={() => void provisionUser(person)}
                          >
                            Хайрцаг үүсгэх
                          </button>
                        )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        ) : (
          <div className={`mail-layout ${selected ? "has-selected" : ""}`}>
            <section className="mail-list">
              <div className="list-heading">
                <div className="section-kicker">ШУУДАНГИЙН ХАЙРЦАГ</div>
                <div className="list-title">
                  <h1>{folders.find((item) => item.id === folder)?.label}</h1>
                  <button
                    className="icon-button"
                    onClick={() => {
                      setReplyTo("");
                      setReplySubject("");
                      setCompose(true);
                    }}
                    aria-label="Шинэ захидал"
                  >
                    <Plus size={20} />
                  </button>
                </div>
              </div>
              <div className="list-meta">
                <span>БҮХ ЗАХИДАЛ</span>
                <button
                  className="icon-button"
                  aria-label="Шуудан шинэчлэх"
                  disabled={loadingMail || !session.mailReady}
                  onClick={() => setMailRevision((value) => value + 1)}
                >
                  <RefreshCw size={17} />
                </button>
              </div>
              <div className="messages">
                {!session.mailReady ? (
                  <div className="list-empty">
                    <div className="empty-icon">
                      <Mail size={22} />
                    </div>
                    <b>
                      {session.mailConfigured
                        ? "Шуудангийн хайрцаг бэлэн болоогүй"
                        : "Имэйл үйлчилгээ холбогдоогүй"}
                    </b>
                    <p>Шуудангаа ашиглахын тулд админтайгаа холбогдоно уу.</p>
                  </div>
                ) : loadingMail ? (
                  <div className="list-empty">
                    <p>Шуудан ачаалж байна...</p>
                  </div>
                ) : mailError ? (
                  <div className="list-empty">
                    <p role="alert">{mailError}</p>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="list-empty">
                    <div className="empty-icon">
                      <Inbox size={22} />
                    </div>
                    <b>Одоогоор захидал алга</b>
                    <p>Таны захидлууд энд харагдана.</p>
                  </div>
                ) : (
                  messages.map((message) => (
                    <button
                      key={message.id}
                      className={`message-row ${message.isRead ? "" : "unread"} ${selected?.id === message.id ? "selected" : ""}`}
                      onClick={() => void openMessage(message)}
                    >
                      <span className="avatar message-avatar">
                        {initial(message.from?.name || message.from?.address)}
                      </span>
                      <span className="message-copy">
                        <span className="message-top">
                          <b>
                            {message.from?.name ||
                              message.from?.address ||
                              message.to[0]?.address ||
                              "Захидал"}
                          </b>
                          <small title={message.date || undefined}>
                            {formatMessageDate(message.date)}
                          </small>
                        </span>
                        <strong>{message.subject || "Гарчиггүй"}</strong>
                        <span>{message.preview || ""}</span>
                      </span>
                    </button>
                  ))
                )}
                {nextCursor && !loadingMail && (
                  <button
                    className="secondary load-more"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                  >
                    {loadingMore ? "Ачаалж байна..." : "Нэмж харах"}
                  </button>
                )}
              </div>
              <div className="list-footer">
                <ShieldCheck size={15} /> Таны байгууллагын шуудан
              </div>
            </section>
            <section className="reading">
              {selected ? (
                <>
                  <div className="reading-toolbar">
                    <button
                      className="icon-button back-list"
                      onClick={() => {
                        detailRequest.current++;
                        setSelected(null);
                      }}
                      aria-label="Жагсаалт руу буцах"
                    >
                      <ChevronLeft size={19} />
                    </button>
                    <span>ЗАХИДАЛ</span>
                  </div>
                  <article className="message-detail">
                    <h2>{selected.subject || "Гарчиггүй"}</h2>
                    <div className="detail-sender">
                      <span className="avatar">
                        {initial(selected.from?.name || selected.from?.address)}
                      </span>
                      <div>
                        <b>{selected.from?.name || selected.from?.address}</b>
                        <small title={selected.date || undefined}>
                          {formatMessageDate(selected.date)}
                        </small>
                      </div>
                    </div>
                    <div className="message-body">
                      {detailLoading ? (
                        "Захидал ачаалж байна..."
                      ) : detailError ? (
                        <span role="alert">{detailError}</span>
                      ) : (
                        <MessageContent body={selected.body || ""} />
                      )}
                    </div>
                    <button
                      className="secondary reply-button"
                      onClick={() => {
                        setReplyTo(selected.from?.address || "");
                        setReplySubject(
                          selected.subject.startsWith("Re:")
                            ? selected.subject
                            : `Re: ${selected.subject}`,
                        );
                        setCompose(true);
                      }}
                    >
                      Хариу бичих
                    </button>
                  </article>
                </>
              ) : (
                <div className="reading-empty">
                  <div className="empty-illustration">
                    <div className="illustration-ring ring-one" />
                    <div className="illustration-ring ring-two" />
                    <div className="illustration-envelope">
                      <Mail size={39} strokeWidth={1.4} />
                    </div>
                    <span className="illustration-spark">
                      <Sparkles size={17} />
                    </span>
                  </div>
                  <h2>Таны шуудан, нэг дор.</h2>
                  <p>
                    Унших захидлаа сонгоно уу.
                    <br />
                    Таны ажлын харилцаа эндээс эхэлнэ.
                  </p>
                  <div className="reading-hint">
                    <span /> ТАЙВАН, ЦЭГЦТЭЙ АЖИЛЛАЯ
                  </div>
                </div>
              )}
              <div className="reading-footer">
                MGL OFFICE MAIL <span>•</span> ТАНЫ АЖЛЫН ОРОН ЗАЙ
              </div>
            </section>
          </div>
        )}
      </section>
      {compose && (
        <div
          className="compose-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy)
              setCompose(false);
          }}
        >
          <div
            ref={dialogRef}
            className="modal compose-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="compose-title"
          >
            <div className="modal-head">
              <div>
                <div className="section-kicker">ШИНЭ ЗАХИДАЛ</div>
                <h2 id="compose-title">Захидал бичих</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Хаах"
                disabled={busy}
                onClick={() => setCompose(false)}
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={sendMail}>
              <label>
                Хэнээс
                <input value={user.email || "Хаяг оноогоогүй"} readOnly />
              </label>
              <label>
                Хэнд
                <input
                  name="to"
                  defaultValue={replyTo}
                  type="email"
                  placeholder="name@company.mn"
                  required
                  autoFocus
                />
              </label>
              <label>
                Гарчиг
                <input
                  name="subject"
                  defaultValue={replySubject}
                  placeholder="Захидлын гарчиг"
                  required
                />
              </label>
              <label>
                Захидал
                <textarea
                  name="body"
                  placeholder="Энд бичнэ үү..."
                  rows={8}
                  required
                />
              </label>
              {composeError && (
                <p className="error" role="alert">
                  {composeError}
                </p>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => setCompose(false)}
                >
                  Болих
                </button>
                <button
                  className="primary"
                  disabled={busy || !session.mailReady}
                >
                  <Send size={16} /> {busy ? "Түр хүлээнэ үү..." : "Илгээх"}
                </button>
              </div>
              {!session.mailReady && (
                <p className="modal-note">
                  Имэйл үйлчилгээ холбогдоогүй байна.
                </p>
              )}
            </form>
          </div>
        </div>
      )}
      {editing && (
        <div className="modal-backdrop">
          <div
            ref={dialogRef}
            className="modal small-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-title"
          >
            <div className="modal-head">
              <div>
                <div className="section-kicker">ХЭРЭГЛЭГЧ</div>
                <h2 id="edit-title">{editing.name}</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Хаах"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={saveUser}>
              <p className="modal-note">
                Хаягийг оноосны дараа шуудангийн хайрцгийг үүсгэнэ үү.
              </p>
              <label>
                Имэйл хаяг
                <input
                  name="email"
                  type="email"
                  defaultValue={editing.email || ""}
                  placeholder="name@mglbusiness.mn"
                />
              </label>
              <label>
                Төлөв
                <select name="status" defaultValue={editing.status}>
                  <option value="pending">Хүлээгдэж буй</option>
                  <option value="active">Идэвхтэй</option>
                  <option value="disabled">Идэвхгүй</option>
                </select>
              </label>
              <label>
                Эрх
                <select name="role" defaultValue={editing.role}>
                  <option value="user">Хэрэглэгч</option>
                  <option value="admin">Админ</option>
                </select>
              </label>
              {adminError && (
                <p className="error" role="alert">
                  {adminError}
                </p>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                >
                  Болих
                </button>
                <button className="primary" disabled={busy}>
                  Хадгалах
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
