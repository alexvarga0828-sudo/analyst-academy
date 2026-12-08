import BacktestBanner from "./components/BacktestBanner.jsx";
import React, { useEffect, useState } from "react";
import LearnPage from "./pages/LearnPage.jsx";
import PlayPage from "./pages/PlayPage.jsx";
import DataCheckPage from "./pages/DataCheckPage.jsx";
import DcfTestPage from "./pages/DcfTestPage.jsx";
import VerifyPage from "./pages/VerifyPage.jsx";
import BiasesPage from "./pages/BiasesPage.jsx";
import AiUsePage from "./pages/AiUsePage.jsx";

const ICONS = {
  learn: "M4 19V6l8-3 8 3v13M9 21v-6h6v6",
  play: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2zM9 9l6 3-6 3z",
  research: "M4 20h16M6 16V9M11 16V5M16 16v-4",
  check: "M9 12l2 2 4-4M5 4h14v16H5z",
  dcf: "M4 20h16M6 16l4-5 3 3 5-7",
  verify: "M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z",
  biases: "M12 4v16M5 8l7-4 7 4M5 8l-2 6h4zM19 8l-2 6h4z",
  ai: "M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3M7 7h10v10H7z",
};

export const MAIN = [
  { id: "learn", label: "Learn", icon: "learn", hint: "Value any stock step by step" },
  { id: "play", label: "Play", icon: "play", hint: "Swipe through historical picks" },
];
export const RESEARCH = [
  { id: "dcf-test", label: "Does the DCF work?", icon: "dcf", hint: "Backtest on all Play cards" },
  { id: "verify", label: "How we verified the data", icon: "verify", hint: "App values vs SEC 10-K filings" },
  { id: "biases", label: "Biases & limitations", icon: "biases", hint: "Look-ahead, survivorship, sectors" },
  { id: "ai", label: "How AI was used", icon: "ai", hint: "What AI built, what we decided, bugs caught" },
  { id: "check", label: "Data check", icon: "check", hint: "Every input number, dated and sourced" },
];
const ALL = [...MAIN, { id: "research", label: "Research" }, ...RESEARCH];

function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function initialPage() {
  const h = window.location.hash.replace("#", "");
  return ALL.some((p) => p.id === h) ? h : "learn";
}

function ResearchHub({ go }) {
  return (
    <div className="page">
      <div className="page-head">
        <h1>Research</h1>
        <p className="lead">Is the app's output valid? The evidence, the weak spots, and how it was built.</p>
      </div>
      <BacktestBanner go={go} />
      <div className="hub">
        {RESEARCH.map((p) => (
          <button key={p.id} className="hub-item" onClick={() => go(p.id)}>
            <Icon name={p.icon} />
            <span>
              <b>{p.label}</b>
              <span className="small muted block">{p.hint}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState(initialPage);

  useEffect(() => {
    const onHash = () => setPage(initialPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (id) => {
    window.location.hash = id;
    setPage(id);
    window.scrollTo(0, 0);
  };
  const inResearch = page === "research" || RESEARCH.some((p) => p.id === page);

  const navButton = (p) => (
    <button key={p.id} className={`nav-item ${page === p.id ? "active" : ""}`} onClick={() => go(p.id)}>
      <Icon name={p.icon} />
      <span>
        <span className="nav-label">{p.label}</span>
        <span className="nav-hint">{p.hint}</span>
      </span>
    </button>
  );

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="#fff" />
            <path d="M7 23l6-7 5 4 7-10" stroke="#0b2545" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div>
            <div className="brand-name">Analyst Academy</div>
            <div className="brand-sub">Learn to value a stock</div>
          </div>
        </div>
        <nav className="nav">
          {MAIN.map(navButton)}
          <div className="nav-section">Research</div>
          {RESEARCH.map(navButton)}
        </nav>
        <div className="sidebar-foot">For education only. Not investment advice.</div>
      </aside>

      <header className="topbar">
        <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="#fff" />
          <path d="M7 23l6-7 5 4 7-10" stroke="#0b2545" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="brand-name">Analyst Academy</span>
      </header>

      <main className="main">
        {page === "learn" && <LearnPage go={go} />}
        {page === "play" && <PlayPage go={go} />}
        {page === "research" && <ResearchHub go={go} />}
        {page === "dcf-test" && <DcfTestPage />}
        {page === "verify" && <VerifyPage />}
        {page === "biases" && <BiasesPage />}
        {page === "ai" && <AiUsePage />}
        {page === "check" && <DataCheckPage />}
      </main>

      <nav className="tabbar">
        {[...MAIN, { id: "research", label: "Research", icon: "research" }].map((p) => {
          const active = p.id === "research" ? inResearch : page === p.id;
          return (
            <button key={p.id} className={`tab ${active ? "active" : ""}`} onClick={() => go(p.id)}>
              <Icon name={p.icon} />
              <span>{p.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
