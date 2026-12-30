import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { api, ApiError, query, useAction } from "../../lib/api";
import { validPassword } from "../../lib/format";
import { notifyStoreIdentityMayChange } from "../../lib/storeSessionSync";
import { useStore } from "./StoreContext";
import { Feedback } from "./StoreUI";
import type { User } from "./types";

const redirectOrigin = "https://store.invalid";
const controlCharacters = /[\u0000-\u001f\u007f]/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function safeRedirect(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//") || controlCharacters.test(value)) return "/";
  try {
    const target = new URL(value, redirectOrigin);
    const decodedPath = decodeURIComponent(target.pathname);
    if (
      target.origin !== redirectOrigin ||
      target.pathname.startsWith("//") ||
      decodedPath.startsWith("//") ||
      decodedPath.includes("\\") ||
      controlCharacters.test(decodedPath)
    ) {
      return "/";
    }
    return target.pathname + target.search + target.hash;
  } catch {
    return "/";
  }
}

/**
 * 登录与注册共用的失败文案：把「凭据错误」「邮箱已注册」「服务异常」「网络失败」
 * 分成四种可执行的说明，而不是把底层信息原样抛给顾客。
 */
function authError(reason: unknown, mode: "login" | "register"): string {
  if (reason instanceof ApiError) {
    if (reason.status === 401) return "邮箱或密码不正确，请重新输入。";
    if (reason.status === 409) return reason.message || "该邮箱已注册，请直接登录。";
    if (reason.status >= 500) {
      return `服务暂时无法处理请求（${reason.status}），请稍后再试。`;
    }
    return reason.message;
  }
  return mode === "login"
    ? "网络连接失败，未能登录。请检查网络后重试。"
    : "网络连接失败，未能创建账号。请检查网络后重试。";
}

const passwordHint = "至少 8 位，须包含英文字母和数字，最多 72 字节。";

type LoginState = { email?: string; notice?: string };

function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="acc-auth-page">
      <div className="acc-auth">
        <div className="acc-auth-scene" aria-hidden="true" />
        <div className="acc-auth-col">
          <section className="acc-auth-panel" aria-labelledby="store-auth-title">
            <Link to="/" className="acc-auth-brand" aria-label="返回落木首页">
              <BrandMark />
              <span>
                落木 <small>LUOMU</small>
              </span>
            </Link>
            <header className="acc-auth-head">
              <h1 id="store-auth-title">{title}</h1>
              <p>{description}</p>
            </header>
            {children}
          </section>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { setUser } = useStore();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [params] = useSearchParams();
  const redirect = safeRedirect(params.get("redirect"));
  const next = query({ redirect: redirect === "/" ? undefined : redirect });
  const loginState = state as LoginState | null;
  const [email, setEmail] = useState(loginState?.email ?? "");
  const [password, setPassword] = useState("");
  const action = useAction();
  const [error, setError] = useState("");
  const busy = action.busy;

  const emailInvalid = email.trim() !== "" && !emailPattern.test(email.trim());
  const passwordTooLong = new TextEncoder().encode(password).length > 72;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    void action.run(async () => {
      try {
        if (new TextEncoder().encode(password).length > 72) throw new Error("密码不能超过 72 字节。");
        const user = await api<User>("/auth/login", {
          method: "POST",
          json: { email: email.trim(), password },
        });
        setUser(user);
        notifyStoreIdentityMayChange();
        navigate(redirect, { replace: true });
      } catch (reason) {
        setError(authError(reason, "login"));
      }
    });
  }

  return (
    <AuthShell title="登录" description="登录后可查看订单进度、管理收货地址与收藏。">
      {loginState?.notice && (
        <p className="lm-feedback notice acc-auth-notice" role="status">
          {loginState.notice}
        </p>
      )}
      <form className="acc-auth-form lm-auth-form" onSubmit={submit}>
        <div className="lm-field">
          <label htmlFor="login-email">邮箱</label>
          <input
            id="login-email"
            type="email"
            name="email"
            inputMode="email"
            autoComplete="username"
            required
            maxLength={254}
            disabled={busy}
            aria-invalid={emailInvalid || undefined}
            aria-describedby={emailInvalid ? "login-email-hint" : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {emailInvalid && (
            <small id="login-email-hint" className="lm-field-hint is-invalid" aria-live="polite">
              请填写完整的邮箱地址，例如 name@example.com。
            </small>
          )}
        </div>
        <div className="lm-field">
          <label htmlFor="login-password">密码</label>
          <input
            id="login-password"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            disabled={busy}
            aria-invalid={passwordTooLong || undefined}
            aria-describedby={passwordTooLong ? "login-password-hint" : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {passwordTooLong && (
            <small id="login-password-hint" className="lm-field-hint is-invalid" aria-live="polite">
              密码不能超过 72 字节。
            </small>
          )}
        </div>
        <Feedback error={error} />
        <button className="lm-btn primary lm-btn-full" disabled={busy}>
          {busy ? "正在登录…" : "登录"}
        </button>
        {import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_QUICKFILL !== "false" && (
          <button
            type="button"
            className="lm-btn lm-btn-full acc-auth-quick"
            disabled={busy}
            onClick={() => {
              setError("");
              setEmail("buyer@luomu.demo");
              setPassword("LuoMu@Buyer2026");
            }}
          >
            一键填入演示顾客账号
          </button>
        )}
      </form>
      <div className="acc-auth-foot">
        <span>
          还没有账号？<Link to={`/register${next}`}>立即注册</Link>
        </span>
        <Link to="/admin">管理后台登录</Link>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { setUser } = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const redirect = safeRedirect(params.get("redirect"));
  const loginHref = `/login${query({ redirect: redirect === "/" ? undefined : redirect })}`;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const action = useAction();
  const [error, setError] = useState("");
  const strong = validPassword(password);
  const mismatch = confirmation !== "" && confirmation !== password;
  const emailInvalid = email.trim() !== "" && !emailPattern.test(email.trim());
  const busy = action.busy;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const nickname = String(fields.get("nickname")).trim();
    const address = email.trim();
    void action.run(async () => {
      try {
        if (!nickname) throw new Error("请输入昵称。");
        if (!strong) throw new Error(passwordHint);
        if (password !== confirmation) throw new Error("两次输入的密码不一致。");
        await api("/auth/register", { method: "POST", json: { email: address, nickname, password } });
        let user: User;
        try {
          user = await api<User>("/auth/login", {
            method: "POST",
            json: { email: address, password },
          });
        } catch {
          navigate(loginHref, {
            replace: true,
            state: {
              email: address,
              notice: "账号已创建，自动登录未成功，请使用刚设置的密码登录。",
            } satisfies LoginState,
          });
          return;
        }
        setUser(user);
        notifyStoreIdentityMayChange();
        navigate(redirect, { replace: true });
      } catch (reason) {
        setError(authError(reason, "register"));
      }
    });
  }

  return (
    <AuthShell title="注册账号" description="一个账号即可下单、收藏商品并累积会员消费。">
      <form className="acc-auth-form lm-auth-form" onSubmit={submit}>
        <div className="lm-field">
          <label htmlFor="register-nickname">昵称</label>
          <input
            id="register-nickname"
            name="nickname"
            autoComplete="nickname"
            required
            maxLength={80}
            disabled={busy}
          />
          <small className="lm-field-hint">结算与评价时展示这个昵称。</small>
        </div>
        <div className="lm-field">
          <label htmlFor="register-email">邮箱</label>
          <input
            id="register-email"
            type="email"
            name="email"
            inputMode="email"
            autoComplete="username"
            required
            maxLength={254}
            disabled={busy}
            aria-invalid={emailInvalid || undefined}
            aria-describedby={emailInvalid ? "register-email-hint" : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {emailInvalid && (
            <small id="register-email-hint" className="lm-field-hint is-invalid" aria-live="polite">
              请填写完整的邮箱地址，例如 name@example.com。
            </small>
          )}
        </div>
        <div className="lm-field">
          <label htmlFor="register-password">密码</label>
          <input
            id="register-password"
            type="password"
            name="password"
            autoComplete="new-password"
            required
            disabled={busy}
            aria-describedby="register-password-hint"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <small
            id="register-password-hint"
            className={`lm-field-hint${strong ? " is-valid" : password && !strong ? " is-invalid" : ""}`}
            aria-live="polite"
          >
            {strong ? "密码符合安全要求。" : passwordHint}
          </small>
        </div>
        <div className="lm-field">
          <label htmlFor="register-confirmation">确认密码</label>
          <input
            id="register-confirmation"
            type="password"
            name="confirmation"
            autoComplete="new-password"
            required
            disabled={busy}
            aria-describedby="register-confirmation-hint"
            aria-invalid={mismatch || undefined}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          <small
            id="register-confirmation-hint"
            className={`lm-field-hint${mismatch ? " is-invalid" : confirmation && !mismatch ? " is-valid" : ""}`}
            aria-live="polite"
          >
            {mismatch ? "两次输入的密码不一致。" : confirmation && !mismatch ? "两次输入一致。" : ""}
          </small>
        </div>
        <Feedback error={error} />
        <button className="lm-btn primary lm-btn-full" disabled={busy}>
          {busy ? "正在创建账号…" : "注册"}
        </button>
      </form>
      <div className="acc-auth-foot">
        <span>
          已有账号？<Link to={loginHref}>去登录</Link>
        </span>
      </div>
    </AuthShell>
  );
}
