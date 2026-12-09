"use client";

import { useActionState, useState } from "react";
import { signIn, signUp, type AuthState } from "./actions";

export function AuthForm() {
  const [mode, setMode] = useState<"connexion" | "inscription">("connexion");
  const [loginState, loginAction, loginPending] = useActionState(signIn, {} as AuthState);
  const [signupState, signupAction, signupPending] = useActionState(signUp, {} as AuthState);

  const isLogin = mode === "connexion";
  const state = isLogin ? loginState : signupState;
  const pending = isLogin ? loginPending : signupPending;

  return (
    <div className="card auth">
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={isLogin}
          className={isLogin ? "tab active" : "tab"}
          onClick={() => setMode("connexion")}
        >
          Se connecter
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!isLogin}
          className={!isLogin ? "tab active" : "tab"}
          onClick={() => setMode("inscription")}
        >
          Créer un compte
        </button>
      </div>

      <form action={isLogin ? loginAction : signupAction} className="stack" key={mode}>
        <label className="field">
          <span>Adresse e-mail</span>
          <input name="email" type="email" autoComplete="email" required defaultValue={state.email} />
        </label>
        <label className="field">
          <span>Mot de passe</span>
          <input
            name="password"
            type="password"
            autoComplete={isLogin ? "current-password" : "new-password"}
            minLength={8}
            required
          />
        </label>
        {state.error && (
          <p className="notice error" role="alert">
            {state.error}
          </p>
        )}
        {state.info && <p className="notice info">{state.info}</p>}
        <button type="submit" className="button primary" disabled={pending}>
          {pending ? "Un instant…" : isLogin ? "Se connecter" : "Créer mon compte"}
        </button>
      </form>
    </div>
  );
}
