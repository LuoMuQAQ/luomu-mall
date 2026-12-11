import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { api, query, useAction } from "../../lib/api";
import { validPassword } from "../../lib/format";
import { useStore } from "./StoreContext";
import { Feedback } from "./StoreUI";
import type { User } from "./types";

const redirectOrigin = "https://store.invalid";
const controlCharacters = /[\u0000-\u001f\u007f]/;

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
    <div className="lm-container lm-page lm-auth-wrap">
      <section className="lm-surface lm-auth-card" aria-labelledby="store-auth-title">
        <header className="lm-auth-head">
          <Link to="/" className="lm-auth-mark" aria-label="返回落木首页">
            <BrandMark />
          </Link>
          <h1 id="store-auth-title">{title}</h1>
          <p>{description}</p>
        </header>
        {children}
      </section>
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      if (new TextEncoder().encode(password).length > 72) throw new Error("密码不能超过 72 字节。");
      const user = await api<User>("/auth/login", {
        method: "POST",
        json: { email: email.trim(), password },
      });
      setUser(user);
      navigate(redirect, { replace: true });
    });
  }

  return (
    <AuthShell title="登录落木" description="登录后管理购物袋、订单进度、收藏夹与会员等级。">
      <Feedback error={action.error} notice={loginState?.notice} />
      <form className="lm-auth-form" onSubmit={submit}>
        <label className="lm-field">
          邮箱
          <input
            type="email"
            name="email"
            autoComplete="username"
            required
            maxLength={254}
            disabled={action.busy}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="lm-field">
          密码
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            disabled={action.busy}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button className="lm-btn primary lm-btn-full" disabled={action.busy}>
          {action.busy ? "正在登录…" : "登录"}
        </button>
        {import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_QUICKFILL !== "false" && (
          <button
            type="button"
            className="lm-btn lm-btn-full"
            disabled={action.busy}
            onClick={() => {
              setEmail("buyer@luomu.demo");
              setPassword("LuoMu@Buyer2026");
            }}
          >
            一键填入演示顾客账号
          </button>
        )}
      </form>
      <div className="lm-auth-foot">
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
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const action = useAction();
  const strong = validPassword(password);
  const mismatch = confirmation !== "" && confirmation !== password;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const nickname = String(fields.get("nickname")).trim();
    const email = String(fields.get("email")).trim();
    void action.run(async () => {
      if (!nickname) throw new Error("请输入昵称。");
      if (!strong) throw new Error(passwordHint);
      if (password !== confirmation) throw new Error("两次输入的密码不一致。");
      await api("/auth/register", { method: "POST", json: { email, nickname, password } });
      let user: User;
      try {
        user = await api<User>("/auth/login", { method: "POST", json: { email, password } });
      } catch {
        navigate(loginHref, {
          replace: true,
          state: {
            email,
            notice: "账号已创建，自动登录未成功，请使用刚设置的密码登录。",
          } satisfies LoginState,
        });
        return;
      }
      setUser(user);
      navigate(redirect, { replace: true });
    });
  }

  return (
    <AuthShell title="注册落木账号" description="一个账号即可下单、收藏商品并累积会员消费。">
      <Feedback error={action.error} />
      <form className="lm-auth-form" onSubmit={submit}>
        <label className="lm-field">
          昵称
          <input name="nickname" autoComplete="nickname" required maxLength={80} disabled={action.busy} />
        </label>
        <label className="lm-field">
          邮箱
          <input
            type="email"
            name="email"
            autoComplete="username"
            required
            maxLength={254}
            disabled={action.busy}
          />
        </label>
        <div className="lm-field">
          <label htmlFor="register-password">密码</label>
          <input
            id="register-password"
            type="password"
            name="password"
            autoComplete="new-password"
            required
            disabled={action.busy}
            aria-describedby="register-password-hint"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <small
            id="register-password-hint"
            className={`lm-field-hint${strong ? " is-valid" : ""}`}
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
            disabled={action.busy}
            aria-describedby="register-confirmation-hint"
            aria-invalid={mismatch}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          <small
            id="register-confirmation-hint"
            className="lm-field-hint is-invalid"
            aria-live="polite"
          >
            {mismatch ? "两次输入的密码不一致。" : null}
          </small>
        </div>
        <button className="lm-btn primary lm-btn-full" disabled={action.busy}>
          {action.busy ? "正在创建账号…" : "注册"}
        </button>
      </form>
      <div className="lm-auth-foot">
        <span>
          已有账号？<Link to={loginHref}>去登录</Link>
        </span>
      </div>
    </AuthShell>
  );
}
