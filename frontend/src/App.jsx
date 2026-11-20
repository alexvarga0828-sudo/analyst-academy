import React, { useEffect, useState } from "react";
import LearnPage from "./pages/LearnPage.jsx";
import PlayPage from "./pages/PlayPage.jsx";
import DataCheckPage from "./pages/DataCheckPage.jsx";

const PAGES = [
  { id: "learn", label: "Learn", icon: "M4 19V6l8-3 8 3v13M9 21v-6h6v6", hint: "Value any stock step by step" },
  { id: "play", label: "Play", icon: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2zM9 9l6 3-6 3z", hint: "Swipe through historical picks" },
  { id: "check", label: "Data check", icon: "M9 12l2 2 4-4M5 4h14v16H5z", hint: "Verify every input number" },
];

function Icon({ d }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function initialPage() {
  const h = window.location.hash.replace("#", "");
  return PAGES.some((p) => p.id === h) ? h : "learn";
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
          {PAGES.map((p) => (
            <button key={p.id} className={`nav-item ${page === p.id ? "active" : ""}`} onClick={() => go(p.id)}>
              <Icon d={p.icon} />
              <span>
                <span className="nav-label">{p.label}</span>
                <span className="nav-hint">{p.hint}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          For education only. Not investment advice.
        </div>
      </aside>

      <header className="topbar">
        <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="#fff" />
          <path d="M7 23l6-7 5 4 7-10" stroke="#0b2545" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="brand-name">Analyst Academy</span>
      </header>

      <main className="main">
        {page === "learn" && <LearnPage />}
        {page === "play" && <PlayPage />}
        {page === "check" && <DataCheckPage />}
      </main>

      <nav className="tabbar">
        {PAGES.map((p) => (
          <button key={p.id} className={`tab ${page === p.id ? "active" : ""}`} onClick={() => go(p.id)}>
            <Icon d={p.icon} />
            <span>{p.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
