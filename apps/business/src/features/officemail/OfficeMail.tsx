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
  LoaderCircle,
  LogOut,
  Mail,
  Menu,
  Plus,
  Search,
  RefreshCw,
  Reply,
  ReplyAll,
  Forward,
  Minimize2,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  ShieldAlert,
  CreditCard,
  Users,
  MailWarning,
  X,
} from "lucide-react";

import type {
  User,
  MailMessage,
  MailMessageDetail,
  MailFolder as Folder,
  MailMessagesResponse,
  SessionResponse as Session,
  SendMailResponse,
} from "./contracts";
import { formatMessageDate, MessageContent } from "./message-content";
import { draftHasContent, emptyDraft, messageDraft, outgoingBody, recipientAddresses, replyRecipients } from "./compose";
import type { ComposeDraft, ComposeMode } from "./compose";

import { request } from "./api";
import { BillingPanel, ManualPaymentForm, SubscriptionNotice } from "./billing-panel";
import { DirectorySearch } from "./directory-search";

type Message = MailMessage & Partial<Pick<MailMessageDetail, "body" | "links" | "bodyParts" | "conversation" | "conversationTruncated">>;
const sidebarPreferenceKey = "officemail.sidebar.collapsed";
const folders: { id: Folder; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "Ирсэн", icon: Inbox },
  { id: "sent", label: "Илгээсэн", icon: Send },
  { id: "drafts", label: "Ноорог", icon: FileText },
  { id: "junk", label: "Spam", icon: ShieldAlert },
  { id: "trash", label: "Устгасан", icon: Trash2 },
];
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
  const [listResult, setListResult] = useState<{ folder: Folder; search: string; total: number | null } | null>(null);
  const [folderCounts, setFolderCounts] = useState<NonNullable<MailMessagesResponse["counts"]>>({});
  const [detailCache, setDetailCache] = useState<Record<string, MailMessageDetail>>({});
  const [compose, setCompose] = useState(false);
  const [draft, setDraft] = useState<ComposeDraft>(emptyDraft);
  const composeForm = useRef<HTMLFormElement>(null);
  const recipientInput = useRef<HTMLInputElement>(null);
  const bodyInput = useRef<HTMLTextAreaElement>(null);
  const [composeError, setComposeError] = useState("");
  const [notice, setNotice] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(sidebarPreferenceKey) === "true";
    } catch {
      return false;
    }
  });
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileMenuTrigger = useRef<HTMLButtonElement>(null);
  const [admin, setAdmin] = useState(false);
  const [billingOpen, setBillingOpen] = useState(false);
  const [paymentUser, setPaymentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [adminError, setAdminError] = useState("");
  const [editing, setEditing] = useState<User | null>(null);
  const [logoutError, setLogoutError] = useState("");

  function toggleSidebar() {
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    try {
      window.localStorage.setItem(sidebarPreferenceKey, String(collapsed));
    } catch {
      // Browser storage is optional for the current session.
    }
  }

  async function logout() {
    setLogoutError("");
    setBusy(true);
    try {
      await request("/api/auth/logout", { method: "POST" });
      setMobileMenuOpen(false);
      setSession(null);
      setAdmin(false);
      setUsers([]);
      setMessages([]);
      setSelected(null);
      setDetailCache({});
      setFolderCounts({});
      setListResult(null);
      setNotice("");
      setDraft(emptyDraft());
      setCompose(false);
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
      request<MailMessagesResponse>(
        `/api/mail/messages?folder=${folder}&search=${encodeURIComponent(search)}`,
      )
        .then((data) => {
          if (active) {
            setMessages(data.messages || []);
            setNextCursor(data.nextCursor);
            setListResult({ folder, search, total: data.total ?? null });
            if (data.counts) setFolderCounts(data.counts);
          }
        })
        .catch((error) => {
          if (active) {
            setMessages([]);
            setNextCursor(null);
            setListResult({ folder, search, total: null });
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
    if (!session?.mailReady) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !busyRef.current) setMailRevision((value) => value + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [session?.mailReady]);
  useEffect(() => {
    if (!compose && !editing && !mobileMenuOpen) return;
    const previous = mobileMenuOpen ? mobileMenuTrigger.current : document.activeElement;
    const dialog = mobileMenuOpen ? sidebarRef.current : dialogRef.current;
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((element) => element.getClientRects().length > 0);
    if (compose) {
      (draft.mode === "reply" || draft.mode === "replyAll" ? bodyInput.current : recipientInput.current)?.focus();
    } else focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (compose && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (!busyRef.current) composeForm.current?.requestSubmit();
      }
      if (event.key === "Escape" && mobileMenuOpen) {
        setMobileMenuOpen(false);
      } else if (event.key === "Escape" && !busyRef.current) {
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
    const mobileViewport = mobileMenuOpen ? window.matchMedia("(max-width: 700px)") : null;
    const onViewportChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setMobileMenuOpen(false);
    };
    mobileViewport?.addEventListener("change", onViewportChange);
    window.addEventListener("keydown", onKey);
    return () => {
      mobileViewport?.removeEventListener("change", onViewportChange);
      window.removeEventListener("keydown", onKey);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [compose, editing, draft.mode, mobileMenuOpen]);
  useEffect(() => {
    if (!draftHasContent(draft)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);

  function startCompose(mode: ComposeMode = "new") {
    setComposeError("");
    setMobileMenuOpen(false);
    if (mode !== "new") {
      if (!selected || detailLoading || detailError) return;
      if (draftHasContent(draft)) {
        setNotice("Дуусаагүй ноорог байна. Илгээх эсвэл устгасны дараа хариу бичнэ үү.");
        setCompose(true);
        return;
      }
      setDraft(messageDraft(mode, { ...selected, body: selected.body || "" }, session?.user?.email || ""));
    }
    setCompose(true);
  }
  function refreshMail() {
    if (!session?.mailReady) {
      void loadSession();
      return;
    }
    setLoadingMail(true);
    setMailRevision((value) => value + 1);
  }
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
      if (id === detailRequest.current) {
        setSelected(detail.message);
        setDetailCache((previous) => ({ ...previous, [detail.message.id]: detail.message }));
        setMessages((previous) => previous.map((item) => item.id === message.id ? { ...item, isRead: true } : item));
      }
      setMailRevision((value) => value + 1);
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
  async function moveMessage(destination: "inbox" | "junk" | "trash") {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await request(`/api/mail/messages/${encodeURIComponent(selected.id)}`, { method: "PATCH", body: JSON.stringify({ folder: destination }) });
      detailRequest.current++;
      setSelected(null);
      setDetailCache({});
      setMailRevision(value => value + 1);
      setNotice(destination === "junk" ? "Spam руу шилжүүллээ." : destination === "inbox" ? "Ирсэн рүү шилжүүллээ." : "Устгасан руу шилжүүллээ.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Шилжүүлж чадсангүй."); }
    finally { setBusy(false); }
  }
  async function loadUsers() {
    setAdmin(true);
    setBillingOpen(false);
    setMobileMenuOpen(false);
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
    setNotice("");
    setAdminError("");
    const form = new FormData(event.currentTarget);
    const [localPart, domain] = String(form.get("email") || "").trim().toLowerCase().split("@");
    try {
      const { user: saved } = await request<{ user: User }>("/api/admin/users", {
        method: "PATCH",
        body: JSON.stringify({
          id: editing.id,
          localPart: localPart || null,
          domain: domain || null,
          status: form.get("status"),
          role: form.get("role"),
        }),
      });
      setEditing(null);
      const editedSelf = saved.id === session?.user?.id;
      if (editedSelf) await loadSession();
      if (editedSelf && (saved.role !== "admin" || saved.status !== "active")) setAdmin(false);
      else await loadUsers();
      setNotice(saved.status === "active" && saved.email && saved.mailboxStatus === "ready"
        ? `${saved.email} хаяг захидал хүлээн авахад бэлэн.`
        : "Хэрэглэгчийн мэдээллийг хадгаллаа.");
    } catch (error) {
      setAdminError(
        error instanceof Error ? error.message : "Хадгалж чадсангүй.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function removeUser() {
    if (!editing || editing.id === session?.user?.id || busy) return;
    const confirmed = window.confirm(
      `${editing.name} (${editing.email || editing.phone}) хэрэглэгчийг Office Mail-аас хасах уу?\n\nНэвтрэх эрх хаагдана. Өмнөх захидал, төлбөрийн түүх хадгалагдана.`,
    );
    if (!confirmed) return;
    setBusy(true);
    setAdminError("");
    setNotice("");
    try {
      await request(`/api/admin/users/${encodeURIComponent(editing.id)}`, { method: "DELETE" });
      setUsers((current) => current.filter((person) => person.id !== editing.id));
      setEditing(null);
      setNotice(`${editing.name} хэрэглэгчийг Office Mail-аас хаслаа.`);
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : "Хэрэглэгчийг хасаж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }
  async function sendMail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setComposeError("");
    try {
      const result = await request<SendMailResponse>("/api/mail/send", {
        method: "POST",
        body: JSON.stringify({
          to: recipientAddresses(draft.to),
          subject: draft.subject.trim(),
          body: outgoingBody(draft),
          replyToMessageId: draft.replyToMessageId,
        }),
      });
      setCompose(false);
      setDraft(emptyDraft());
      setMailRevision((value) => value + 1);
      setNotice(result.rejectedRecipients?.length
        ? `Захидал ${result.rejectedRecipients.join(", ")} хаягт хүрсэнгүй. Бусад хаяг руу илгээхээр хүлээн авлаа.`
        : "Захидлыг илгээхээр хүлээн авлаа.");
      if (draft.replyToMessageId && selected?.id === draft.replyToMessageId) await openMessage(selected);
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
  const composeLabel = draftHasContent(draft) ? "Ноорог үргэлжлүүлэх" : "Шинэ захидал";
  const sidebarToggleLabel = sidebarCollapsed ? "Цэс дэлгэх" : "Цэс хураах";
  const activeFolder = admin || billingOpen ? null : folder;
  const folderInfo = folders.find((item) => item.id === folder) ?? folders[0];
  const FolderIcon = folderInfo.icon;
  const currentResult = listResult?.folder === folder && listResult.search === search ? listResult : null;
  const waitingForList = !currentResult || (loadingMail && !messages.length);
  const total = session.mailReady && !mailError ? currentResult?.total : null;
  const unreadCount = currentResult && !mailError && folder === "inbox" && !search.trim() ? folderCounts.inbox?.unread : 0;
  return (
    <main className="workspace">
      <aside
        id="officemail-sidebar"
        ref={sidebarRef}
        className={`sidebar ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${mobileMenuOpen ? "sidebar-open" : ""}`}
        role={mobileMenuOpen ? "dialog" : undefined}
        aria-modal={mobileMenuOpen || undefined}
        aria-label="Үндсэн цэс"
      >
        <div className="sidebar-brand">
          <button
            type="button"
            className="icon-button desktop-menu"
            aria-label={sidebarToggleLabel}
            title={sidebarToggleLabel}
            aria-controls="officemail-sidebar"
            aria-expanded={!sidebarCollapsed}
            onClick={toggleSidebar}
          >
            <Menu size={21} />
          </button>
          <Brand light />
          <button
            className="icon-button mobile-close"
            aria-label="Цэс хаах"
            onClick={() => setMobileMenuOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <button
          className="compose-button"
          title={composeLabel}
          onClick={() => startCompose()}
        >
          <Plus size={19} /> <span className="nav-text">{composeLabel}</span>
        </button>
        <div className="nav-label">ШУУДАНГИЙН ХАЙРЦАГ</div>
        <nav aria-label="Шуудангийн хавтас">
          {folders.map((item) => (
            <button
              key={item.id}
              title={item.label}
              className={`nav-item ${activeFolder === item.id ? "active" : ""}`}
              aria-current={activeFolder === item.id ? "page" : undefined}
              onClick={() => {
                setFolder(item.id);
                detailRequest.current++;
                setSelected(null);
                setAdmin(false);
                setBillingOpen(false);
                setMobileMenuOpen(false);
              }}
            >
              <item.icon size={18} />
              <span className="nav-text">{item.label}</span>
              {folderCounts[item.id] && <span className="folder-count" title={`Нийт ${folderCounts[item.id]?.total} захидал`} aria-label={`Нийт ${folderCounts[item.id]?.total} захидал`}>{folderCounts[item.id]?.total}</span>}
            </button>
          ))}
        </nav>
        {user.role === "admin" && (
          <>
            <div className="nav-label manage-label">УДИРДЛАГА</div>
            <button
              title="Хэрэглэгчид"
              className={`nav-item ${admin ? "active" : ""}`}
              aria-current={admin ? "page" : undefined}
              onClick={() => void loadUsers()}
            >
              <Users size={18} /> <span className="nav-text">Хэрэглэгчид</span>
            </button>
          </>
        )}
        <button
          title="Сарын төлбөр"
          className={`nav-item ${billingOpen ? "active" : ""}`}
          aria-current={billingOpen ? "page" : undefined}
          onClick={() => { setBillingOpen(true); setAdmin(false); setMobileMenuOpen(false); }}
        >
          <CreditCard size={18} /> <span className="nav-text">Сарын төлбөр</span>
        </button>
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
            <button
              type="button"
              className="sidebar-account"
              aria-label="Профайлын мэдээлэл"
              aria-haspopup="dialog"
              popoverTarget="officemail-profile"
              onClick={() => setMobileMenuOpen(false)}
            >
              <span className="avatar">{initial(user.name)}</span>
              <span className="account-name">
                <b>{user.name}</b>
                <small>{user.email || user.phone}</small>
              </span>
            </button>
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
      <button
        className="menu-overlay"
        aria-label="Цэс хаах"
        tabIndex={-1}
        inert={!mobileMenuOpen}
        onClick={() => setMobileMenuOpen(false)}
      />
      <section className="workspace-main" inert={mobileMenuOpen}>
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Цэс нээх"
            ref={mobileMenuTrigger}
            aria-controls="officemail-sidebar"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(true)}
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
            <button
              type="button"
              className="icon-button profile-trigger"
              aria-label="Профайлын мэдээлэл"
              title="Профайлын мэдээлэл"
              aria-haspopup="dialog"
              popoverTarget="officemail-profile"
            >
              <span className="avatar small">{initial(user.name)}</span>
            </button>
          </div>
        </header>
        {session.mailReady && !billingOpen && <SubscriptionNotice onManage={() => { setBillingOpen(true); setAdmin(false); }} />}
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button onClick={() => setNotice("")} aria-label="Мэдэгдэл хаах">
              <X size={16} />
            </button>
          </div>
        )}
        {billingOpen ? <BillingPanel /> : admin ? (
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
            <DirectorySearch onAdded={async () => { await loadUsers(); await loadSession(); }} />
            {paymentUser && <ManualPaymentForm key={paymentUser.id} user={paymentUser} onClose={() => setPaymentUser(null)} onPaid={() => { setNotice("5,000₮ төлбөр бүртгэгдэж, нэг сараар сунгалаа."); setPaymentUser(null); }} />}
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
                        onClick={() => { setAdminError(""); setEditing(person); }}
                      >
                        Засах
                      </button>
                      {person.mailboxStatus === "ready" && <button className="text-button" onClick={() => setPaymentUser(person)}>Төлбөр бүртгэх</button>}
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
              <header className="list-heading">
                <div className="list-title">
                  <span className="folder-symbol" aria-hidden="true"><FolderIcon size={20} /></span>
                  <div>
                    <h1>{folderInfo.label}</h1>
                    {Boolean(unreadCount) && <span className="folder-unread">{unreadCount} уншаагүй</span>}
                  </div>
                </div>
                <div className="folder-actions">
                  {total != null && <span className="list-range" aria-live="polite">
                    {messages.length > 0 && messages.length < total ? `1–${messages.length} / нийт ${total}` : `${total} захидал`}
                  </span>}
                  <button
                    className="icon-button"
                    aria-label="Шуудан шинэчлэх"
                    title="Шуудан шинэчлэх"
                    disabled={session.mailReady && (waitingForList || loadingMail)}
                    onClick={refreshMail}
                  >
                    <RefreshCw size={17} />
                  </button>
                  <button
                    className="icon-button list-compose"
                    onClick={() => startCompose()}
                    aria-label="Шинэ захидал"
                    title="Шинэ захидал"
                  >
                    <Plus size={20} />
                  </button>
                </div>
              </header>
              <div className="messages" data-folder={folder} aria-busy={session.mailReady && (waitingForList || loadingMail)}>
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
                ) : waitingForList ? (
                  <div className="list-empty" role="status">
                    <div className="empty-icon"><LoaderCircle className="mail-spinner" size={24} /></div>
                    <b>Захидал ачаалж байна…</b>
                  </div>
                ) : mailError ? (
                  <div className="list-empty list-error">
                    <div className="empty-icon"><MailWarning size={25} /></div>
                    <b>Захидлыг ачаалж чадсангүй</b>
                    <p role="alert">{mailError}</p>
                    <button className="secondary" onClick={refreshMail}><RefreshCw size={16} /> Дахин оролдох</button>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="list-empty">
                    <div className="empty-icon">
                      {search.trim() ? <Search size={25} /> : <FolderIcon size={25} />}
                    </div>
                    <b>{search.trim() ? "Хайлтад тохирох захидал олдсонгүй" : "Энэ хавтаст захидал алга"}</b>
                    {search.trim() && <button className="secondary" onClick={() => setSearch("")}>Хайлт арилгах</button>}
                  </div>
                ) : (
                  messages.map((message) => (
                    <button
                      key={message.id}
                      className={`message-row ${message.isRead ? "" : "unread"} ${selected?.id === message.id ? "selected" : ""}`}
                      onClick={() => void openMessage(message)}
                    >
                      <span className="avatar message-avatar" aria-hidden="true">
                        {initial(folder === "sent" ? message.to[0]?.name || message.to[0]?.address : message.from?.name || message.from?.address)}
                      </span>
                      <span className="message-copy">
                        <span className="message-top">
                          <b>
                            {folder === "sent" ? `Хэнд: ${message.to.map((address) => address.name || address.address).join(", ")}` : message.from?.name ||
                              message.from?.address ||
                              message.to[0]?.address ||
                              "Захидал"}
                          </b>
                          <span className="message-meta">
                            <small title={message.date || undefined}>
                              {formatMessageDate(message.date)}
                            </small>
                            {folder === "inbox" && (
                              <span className="message-read-status">
                                {message.isRead ? "Уншсан" : "Уншаагүй"}
                              </span>
                            )}
                          </span>
                        </span>
                        <strong>{message.subject || "Гарчиггүй"}</strong>
                        <span>{message.preview || ""}</span>
                      </span>
                    </button>
                  ))
                )}
                {nextCursor && currentResult && !mailError && !loadingMail && (
                  <button
                    className="secondary load-more"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                  >
                    {loadingMore ? "Ачаалж байна..." : "Нэмж харах"}
                  </button>
                )}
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
                    <div className="reading-tools">
                      <button className="icon-button" title={folder === "junk" ? "Spam биш" : "Spam болгох"} aria-label={folder === "junk" ? "Spam биш, Ирсэн рүү шилжүүлэх" : "Spam руу шилжүүлэх"} disabled={busy || detailLoading} onClick={() => void moveMessage(folder === "junk" ? "inbox" : "junk")}><ShieldAlert size={18} /></button>
                      {folder !== "trash" && <button className="icon-button" title="Устгасан руу шилжүүлэх" aria-label="Устгасан руу шилжүүлэх" disabled={busy || detailLoading} onClick={() => void moveMessage("trash")}><Trash2 size={18} /></button>}
                      {folder === "trash" && <button className="text-button" disabled={busy} onClick={() => void moveMessage("inbox")}>Сэргээх</button>}
                    </div>
                  </div>
                  <article className="message-detail">
                    <h2>{selected.subject.replace(/^(?:re:\s*)+/i, "") || "Гарчиггүй"}</h2>
                    <div className="conversation-count">{(selected.conversation || [selected]).length} захидал</div>
                    {selected.conversationTruncated && <p className="modal-note">Энэ харилцан ярианы сүүлийн 100 захидлыг харуулж байна.</p>}
                    {(selected.conversation || [selected]).map((message) => {
                      const expanded = message.id === selected.id;
                      const cached = detailCache[message.id];
                      return <section key={message.id} className={`conversation-message ${expanded ? "expanded" : ""}`}>
                        <button className="conversation-summary" aria-expanded={expanded} onClick={() => { if (!expanded) void openMessage(message); }}>
                          <span className="avatar">{initial(message.from?.name || message.from?.address)}</span>
                          <span className="conversation-sender"><b>{message.from?.name || message.from?.address || "Захидал"}</b><small>{expanded ? message.from?.address : message.preview}</small></span>
                          <time dateTime={message.date || undefined}>{formatMessageDate(message.date)}</time>
                          <ChevronDown size={16} className={expanded ? "expanded-chevron" : ""} />
                        </button>
                        {expanded && <div className="conversation-content">
                          <div className="recipient-details">Хэнд: {message.to.map((address) => address.address).join(", ")}{Boolean(message.cc?.length) && <><br />Cc: {message.cc?.map((address) => address.address).join(", ")}</>}</div>
                          <div className="message-body">{detailLoading ? <span role="status">Захидал ачаалж байна...</span> : detailError ? <p role="alert">{detailError}<button className="text-button" onClick={() => void openMessage(message)}>Дахин оролдох</button></p> : <MessageContent body={cached?.body ?? selected.body ?? ""} bodyParts={cached?.bodyParts ?? selected.bodyParts} />}</div>
                        </div>}
                      </section>;
                    })}
                    <div className="message-actions">
                      <button className="secondary" disabled={detailLoading || Boolean(detailError) || !replyRecipients(selected, user.email || "").length} onClick={() => startCompose("reply")}><Reply size={17} /> Хариу бичих</button>
                      {replyRecipients(selected, user.email || "", true).length > 1 && <button className="secondary" disabled={detailLoading || Boolean(detailError)} onClick={() => startCompose("replyAll")}><ReplyAll size={17} /> Бүгдэд хариулах</button>}
                      <button className="secondary" disabled={detailLoading || Boolean(detailError)} onClick={() => startCompose("forward")}><Forward size={17} /> Дамжуулах</button>
                    </div>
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
      <section id="officemail-profile" className="profile-panel" popover="auto" role="dialog" aria-label="Профайлын мэдээлэл">
        <div className="profile-identity">
          <span className="avatar" aria-hidden="true">{initial(user.name)}</span>
          <div>
            <h2>{user.name}</h2>
            <p>{user.email || "Имэйл хаяг оноогоогүй"}</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Профайл хаах"
            popoverTarget="officemail-profile"
            popoverTargetAction="hide"
          >
            <X size={18} />
          </button>
        </div>
        <dl>
          <dt>Утасны дугаар</dt><dd>{user.phone}</dd>
          <dt>Эрх</dt><dd>{user.role === "admin" ? "Админ" : "Хэрэглэгч"}</dd>
        </dl>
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
                <h2 id="compose-title">{draft.mode === "forward" ? "Захидал дамжуулах" : draft.mode === "replyAll" ? "Бүгдэд хариулах" : draft.mode === "reply" ? "Хариу бичих" : "Захидал бичих"}</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Нооргийг хадгалаад хураах"
                title="Бичсэнээ хадгалаад хураах"
                disabled={busy}
                onClick={() => setCompose(false)}
              >
                <Minimize2 size={20} />
              </button>
            </div>
            <form ref={composeForm} onSubmit={sendMail}>
              <label>
                Хэнээс
                <input value={user.email || "Хаяг оноогоогүй"} readOnly />
              </label>
              <label>
                Хэнд
                <input
                  name="to"
                  ref={recipientInput}
                  value={draft.to}
                  onChange={(event) => setDraft((previous) => ({ ...previous, to: event.target.value }))}
                  type="email"
                  multiple
                  onBlur={() => setDraft((previous) => ({ ...previous, to: recipientAddresses(previous.to).join(", ") }))}
                  placeholder="name@company.mn"
                  required
                />
              </label>
              <label>
                Гарчиг
                <input
                  name="subject"
                  value={draft.subject}
                  onChange={(event) => setDraft((previous) => ({ ...previous, subject: event.target.value }))}
                  maxLength={250}
                  placeholder="Захидлын гарчиг"
                  required
                />
              </label>
              <label>
                Захидал
                <textarea
                  name="body"
                  ref={bodyInput}
                  value={draft.body}
                  onChange={(event) => setDraft((previous) => ({ ...previous, body: event.target.value }))}
                  placeholder="Энд бичнэ үү..."
                  rows={8}
                  maxLength={20000}
                  required={draft.mode !== "forward" || !draft.includeQuote}
                />
              </label>
              {draft.quote && <div className="compose-quote"><label className="quote-toggle"><input type="checkbox" checked={draft.includeQuote} onChange={(event) => setDraft((previous) => ({ ...previous, includeQuote: event.target.checked }))} /> Эх захидлыг оруулах</label><details><summary>Эх захидлыг харах</summary><pre>{draft.quote}</pre></details></div>}
              {composeError && (
                <p className="error" role="alert">
                  {composeError}
                </p>
              )}
              {outgoingBody(draft).length > 20000 && <p className="error" role="alert">Захидал эх захидлын хамт 20,000 тэмдэгтээс хэтэрлээ. Эх захидлыг хасах эсвэл бичвэрээ богиносгоно уу.</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  className="icon-button discard-draft"
                  disabled={busy}
                  aria-label="Ноорог устгах"
                  title="Ноорог устгах"
                  onClick={() => {
                    if (draftHasContent(draft) && !window.confirm("Энэ нооргийг устгах уу?")) return;
                    setDraft(emptyDraft());
                    setCompose(false);
                    setComposeError("");
                  }}
                >
                  <Trash2 size={18} />
                </button>
                <button
                  className="primary"
                  disabled={busy || !session.mailReady || outgoingBody(draft).length > 20000}
                >
                  <Send size={16} /> {busy ? "Түр хүлээнэ үү..." : "Илгээх"}
                </button>
              </div>
              <p className="compose-help">Ctrl / ⌘ + Enter — илгээх · Хураасан ноорог энэ хуудсан дээр хадгалагдана.</p>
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
                Идэвхтэй хэрэглэгчийн хаягийг хадгалахад шуудангийн хайрцаг нь автоматаар бэлэн болно.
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
                {editing.id !== user.id && (
                  <button type="button" className="text-button remove-user" disabled={busy} onClick={removeUser}>
                    Хэрэглэгч хасах
                  </button>
                )}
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
