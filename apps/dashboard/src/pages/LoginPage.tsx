import { useState } from 'react';
import { callApi, useAction } from '../api.js';
import { Notice } from '../parts/Notice.js';
import type { User } from '../session.js';

export function LoginPage({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [isNew, setIsNew] = useState(false);
  const { isBusy, error, run } = useAction();

  return (
    <main className="mx-auto max-w-md px-4 py-10 sm:py-20">
      <div className="bg-signal rounded-2xl p-2">
        <div className="rounded-xl border-2 border-white p-6 text-white">
          <h1 className="text-4xl">Rampguard</h1>
          <p className="mt-1 text-lg leading-snug">
            Release to a few users first. If errors rise, it turns the feature off for you.
          </p>
        </div>
      </div>
      <form
        key={String(isNew)}
        className="mt-4 grid gap-4 rounded-2xl bg-white p-6"
        onSubmit={(event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.currentTarget));
          void run(async () => {
            const path = isNew ? '/auth/register' : '/auth/login';
            const { user } = await callApi<{ user: User }>('POST', path, values);
            onSignedIn(user);
          });
        }}
      >
        <h2 className="text-2xl">{isNew ? 'Create an account' : 'Sign in'}</h2>
        {isNew && (
          <label className="grid gap-1">
            Name
            <input name="name" required maxLength={100} autoComplete="name" className="field" />
          </label>
        )}
        <label className="grid gap-1">
          Email
          <input name="email" type="email" required autoComplete="email" className="field" />
        </label>
        <label className="grid gap-1">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={isNew ? 10 : 1}
            autoComplete={isNew ? 'new-password' : 'current-password'}
            className="field"
          />
          {isNew && <span className="text-muted">At least 10 characters.</span>}
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <button type="submit" className="button" disabled={isBusy}>
          {isNew ? 'Create account' : 'Sign in'}
        </button>
        <button
          type="button"
          className="link min-h-11 cursor-pointer"
          onClick={() => {
            setIsNew(!isNew);
          }}
        >
          {isNew ? 'I already have an account' : 'Create an account'}
        </button>
      </form>
    </main>
  );
}
