import { useState } from "react";
import { Link } from "wouter";
import { useGetAuthMe, useGetDashboard } from "@workspace/api-client-react";
import { ExternalLink, Gem, ShieldCheck, Users, Wallet } from "lucide-react";
import { AppShell, ErrorCard, Sk } from "@/components/app-shell";
import { Logo, Wordmark } from "@/components/brand";
import { TipCard } from "@/components/tip-card";
import { TopUpDialog } from "@/components/topup-dialog";
import { errMsg, money } from "@/lib/probet";
import { REFERRAL_PORTAL_URL } from "@/lib/portal-host";

export function DashboardView({ guest = false, name }: { guest?: boolean; name?: string }) {
  const { data, isLoading, error, refetch } = useGetDashboard({
    query: {
      refetchInterval: 15_000,
      refetchOnWindowFocus: true,
      refetchOnMount: "always",
    },
  });
  const [topup, setTopup] = useState(false);
  const displayName = guest ? "Champion" : name || "Champion";
  const authAvailable = true;

  return (
    <>
      {guest && (
        <section className="relative overflow-hidden glass rounded-3xl p-6 md:p-10 mb-6 rise">
          <div className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[hsl(143_50%_35%/.22)] blur-3xl" />
          <div className="relative flex flex-col md:flex-row md:items-center gap-6">
            <Logo className="h-24 w-24 md:h-32 md:w-32" />
            <div className="flex-1">
              <Wordmark size="lg" tagline />
              <p className="mt-4 max-w-lg text-muted-foreground">Explore premium football picks and manage your wallet.</p>
              {authAvailable ? (
                <div className="mt-5 flex flex-wrap gap-3">
                  <Link href="/sign-up" className="btn-blue rounded-xl px-6 py-3 font-bold" data-testid="link-hero-signup">Sign Up</Link>
                  <Link href="/sign-in" className="rounded-xl px-6 py-3 font-bold border border-[hsl(217_80%_50%/.5)] hover:bg-secondary transition-colors" data-testid="link-hero-signin">Login</Link>
                </div>
              ) : (
                <p className="mt-5 text-sm text-muted-foreground">Explore the app without signing in.</p>
              )}
            </div>
            <div className="hidden lg:grid grid-cols-3 gap-2 text-sm">
              {[[Gem, "Premium", "Tips Only"], [Wallet, "Secure", "Wallet"], [ShieldCheck, "M-Pesa Express", "Fast Deposits"]].map(([I, a, b], i) => {
                const Icon = I as typeof Gem;
                return (
                  <div key={i} className="glass rounded-xl px-3 py-2.5 flex items-center gap-2">
                    <Icon className="h-6 w-6 text-primary" /><div><div className="font-bold leading-tight">{a as string}</div><div className="text-xs text-muted-foreground">{b as string}</div></div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <div className="rise">
        <h2 className="font-display text-3xl font-extrabold" data-testid="text-greeting">Hello, {displayName}</h2>
        <p className="text-muted-foreground">Analyze. Predict. Win.</p>
      </div>

      {!guest && (
        <a
          href={REFERRAL_PORTAL_URL}
          data-testid="link-referral-portal-dashboard"
          className="glass mt-4 inline-flex max-w-full items-center gap-3 rounded-2xl px-4 py-3 transition-colors hover:border-primary/40 hover:bg-primary/5"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
            <Users className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">Referral portal</span>
            <span className="block text-xs text-muted-foreground">Separate portal for referral tracking and approvals</span>
          </span>
          <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </a>
      )}

      {isLoading ? (
        <div className="grid gap-4 mt-6"><Sk className="h-28" /><Sk className="h-56" /><Sk className="h-32" /></div>
      ) : error || !data ? (
        <div className="mt-6"><ErrorCard message={errMsg(error)} onRetry={() => refetch()} /></div>
      ) : (
        <div className="grid lg:grid-cols-5 gap-6 mt-6">
          <div className="lg:col-span-3 space-y-6">
            <div className="glass rounded-2xl p-5 flex items-center gap-4 rise" style={{ animationDelay: "60ms" }}>
              <div className="grid h-14 w-14 place-items-center rounded-2xl border border-primary/30 bg-gradient-to-br from-[hsl(143_42%_28%)] to-[hsl(218_34%_14%)]"><Wallet className="h-7 w-7 text-gold" /></div>
              <div className="flex-1">
                <div className="text-sm text-muted-foreground">Wallet Balance</div>
                <div className="font-display text-3xl font-extrabold" data-testid="text-balance">{money(data.wallet.balance, data.wallet.currency)}</div>
              </div>
              <button type="button" onClick={() => setTopup(true)} className="btn-blue rounded-xl px-5 py-2.5 font-bold" data-testid="button-topup">Top Up</button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-xl font-extrabold">VIP Packages</h3>
                <Link href="/tips" className="text-sm text-primary font-semibold" data-testid="link-all-tips">View all</Link>
              </div>
              <div className="space-y-4">
                {data.packages.length === 0 ? <p className="glass rounded-2xl p-6 text-muted-foreground">No tip packages available right now.</p>
                  : data.packages.map((p) => <TipCard key={p.id} pkg={p} compact />)}
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-6">
            <div>
              <h3 className="font-display text-xl font-extrabold mb-3">Today's Features</h3>
              <div className="grid grid-cols-1 gap-3">
                <Link href="/tips" className="glass rounded-2xl p-4 text-center hover:-translate-y-0.5 transition-transform" data-testid="link-feature-tips">
                  <Gem className="h-8 w-8 mx-auto text-primary" /><div className="font-bold mt-2">VIP Packages</div>
                  <div className="text-xs text-muted-foreground">{data.purchasedCount} unlocked</div>
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
      <TopUpDialog open={topup} onOpenChange={setTopup} />
    </>
  );
}

export default function DashboardPage() {
  const { data: session } = useGetAuthMe();
  const guest = !session?.account;
  return <AppShell title="Dashboard"><DashboardView guest={guest} name={session?.account?.fullName || "Champion"} /></AppShell>;
}
