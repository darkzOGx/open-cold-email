"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  ExternalLink,
  Globe2,
  Instagram,
  Loader2,
  Music2,
  Search,
  Users,
} from "lucide-react";
import { runScraperAction, importLeadsAction } from "@/actions/scraper";
import { useWorkspace } from "@/components/LayoutWrapper";
import { validEmail } from "@/components/lead-csv";
import type { ScraperResult } from "@/lib/firecrawl";
import { cn } from "@/lib/utils";

type Platform = ScraperResult["platform"];
type Campaign = { id: string; name: string; status: string };

const platforms = [
  { id: "instagram", name: "Instagram", icon: Instagram, color: "text-pink-300" },
  { id: "tiktok", name: "TikTok", icon: Music2, color: "text-cyan-300" },
] as const;

function sampleProfiles(platform: Platform): ScraperResult[] {
  const profiles =
    platform === "instagram"
      ? [
          ["studio.saffron", "Independent food photography and styling studio in Chicago."],
          ["northloopnotes", "Weekend city guides, coffee walks and neighborhood openings."],
          ["marin.cooks", "Seasonal recipes from a small kitchen on the West Coast."],
          ["theformjournal", "Daily dispatches from the worlds of design and architecture."],
        ]
      : [
          ["littlebench", "Behind the scenes at a family-run furniture workshop."],
          ["gardenlog", "Small-space gardening and balcony projects."],
          ["noon.studio", "Learn the basics of product photography in 60 seconds."],
          ["kitchenindex", "Pantry dinners, ingredient swaps and weekly shopping lists."],
        ];
  return profiles.map(([username, description], i) => ({
    username,
    description,
    platform,
    url: "",
    email: i === 2 ? null : username + "@example.com",
  }));
}

export default function ScraperInterface({
  campaigns,
  hasFirecrawlKey,
}: {
  campaigns: Campaign[];
  hasFirecrawlKey: boolean;
}) {
  const { demo } = useWorkspace();
  const [platform, setPlatform] = useState<Platform>("instagram");
  const [firecrawl, setFirecrawl] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [keywords, setKeywords] = useState("");
  const [running, setRunning] = useState(false);
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState<ScraperResult[]>(() => (demo ? sampleProfiles("instagram") : []));
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState("");
  const [permission, setPermission] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const needsKey = firecrawl && !hasFirecrawlKey && !apiKey.trim();
  const valid = results.flatMap((result, index) => (validEmail(result.email?.trim() || "") ? [index] : []));
  const selectedValid = valid.filter((index) => selected.has(index));
  const allSelected = valid.length > 0 && valid.length === selectedValid.length;
  function show(rows: ScraperResult[]) {
    setResults(rows);
    setPermission(false);
    setSelected(new Set());
    setSearched(true);
  }

  async function start() {
    if (running || importing || needsKey) return;
    setError("");
    setNotice("");
    if (demo) {
      const terms = keywords.trim().toLowerCase().split(/\s+/);
      show(
        sampleProfiles(platform).filter((p) =>
          terms.every((word) => (p.username + " " + p.description).toLowerCase().includes(word)),
        ),
      );
      return;
    }
    setRunning(true);
    try {
      const request = new FormData();
      request.set("platform", platform);
      request.set("keywords", keywords);
      request.set("provider", firecrawl ? "firecrawl" : "local");
      if (firecrawl && apiKey.trim()) request.set("apiKey", apiKey.trim());
      const response = await runScraperAction(request);
      if (!response.success || response.error) {
        setError(response.error || "Search failed. Check your settings and try again.");
        return;
      }
      // Keep edited rows until a replacement search has succeeded.
      show(response.data);
      setNotice(
        "Results for " + keywords.trim() + " on " + (platform === "instagram" ? "Instagram" : "TikTok") + ".",
      );
    } catch {
      setError("Search interrupted. Review the current results before retrying.");
    } finally {
      setRunning(false);
    }
  }

  async function addSelected() {
    if (!target || !selectedValid.length || importing || running || (!demo && !permission)) return;
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const leads = selectedValid.map((i) => ({
        ...results[i],
        email: results[i].email!.trim().toLowerCase(),
      }));
      const result = await importLeadsAction(leads, target, permission);
      if (!result.success) {
        setError(result.error || "Import failed.");
        return;
      }
      const name = campaigns.find((c) => c.id === target)?.name;
      if (!result.imported) {
        setError(
          "No profiles added. Selected addresses may already be in the draft, blocked, unsubscribed or bounced.",
        );
        return;
      }
      setNotice(
        "Imported " +
          result.imported +
          " into " +
          name +
          (result.failed ? " · " + result.failed + " skipped or failed" : ""),
      );
      setSelected(new Set());
      setPermission(false);
    } catch {
      setError("Couldn’t complete the import. Check your campaign before retrying.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <>
      <section className="panel min-w-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
          className="grid items-start gap-4 p-5 lg:grid-cols-2 xl:grid-cols-[1.1fr_.85fr_1.1fr_auto]"
        >
          <fieldset disabled={running || importing} className="min-w-0">
            <legend className="mb-2 text-[13px] font-medium">Platform</legend>
            <div className="grid grid-cols-2 gap-2">
              {platforms.map(({ id, name, icon: Icon, color }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={platform === id}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-[9px] border px-2 py-2.5 text-[13px] font-medium transition-colors",
                    platform === id
                      ? "border-violet-400/60 bg-violet-400/10 text-white"
                      : "border-white/10 text-zinc-400 hover:bg-white/5",
                  )}
                  onClick={() => {
                    if (platform === id) return;
                    setPlatform(id);
                    setNotice("");
                    setError("");
                    if (demo) {
                      setKeywords("");
                      show(sampleProfiles(id));
                    }
                  }}
                >
                  <Icon size={16} className={color} />
                  {name}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0 text-[13px]" disabled={running || importing || demo}>
            <label className="block font-medium">
              Search provider
              <select
                className="field mt-2 w-full disabled:!opacity-80"
                value={firecrawl ? "firecrawl" : "local"}
                onChange={(e) => setFirecrawl(e.target.value === "firecrawl")}
              >
                {demo ? (
                  <option value="local">Sample data</option>
                ) : (
                  <>
                    <option value="local">Local browser</option>
                    <option value="firecrawl">Firecrawl</option>
                  </>
                )}
              </select>
            </label>
            {firecrawl && (
              <label className="mt-4 block">
                Firecrawl API key
                <input
                  className="field mt-2 w-full"
                  type="password"
                  value={apiKey}
                  autoComplete="new-password"
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={hasFirecrawlKey ? "Server key configured" : "Enter a Firecrawl API key"}
                />
                <span className="muted mt-1.5 block text-xs">
                  A key entered here is kept only while this page is open.
                </span>
              </label>
            )}
          </fieldset>
          <label className="text-[13px] font-medium min-w-0 lg:col-span-2 xl:col-span-1">
            Name, topic or city
            <input
              type="search"
              className="field mt-2 w-full"
              name="keywords"
              placeholder={demo ? "Try photography" : "Ceramic studios Chicago"}
              maxLength={120}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              disabled={running || importing}
              required={!demo}
            />
          </label>
          <div className="xl:pt-7 lg:col-span-2 xl:col-span-1">
            <button
              type="submit"
              className="btn primary w-full"
              disabled={running || importing || needsKey || (!demo && !keywords.trim())}
            >
              {running ? <Loader2 size={15} className="animate-spin" /> : <Search size={16} />}
              {running
                ? "Searching…"
                : demo
                  ? "Search samples"
                  : results.length
                    ? "Replace results"
                    : "Start search"}
            </button>
          </div>
        </form>
        <p className="muted flex items-start gap-2 border-t border-white/[.08] px-5 py-3.5 text-[13px]">
          <Globe2 size={15} className="mt-0.5 shrink-0" />
          {demo
            ? "These profiles are fictional. Edit their email addresses and import them into a demo campaign."
            : "Each search requests up to 20 web results and replaces the current list. Firecrawl may use paid credits."}
        </p>
      </section>
      {error && (
        <p role="alert" className="text-sm text-rose-300 [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="flex items-start gap-2 text-sm text-emerald-300 [overflow-wrap:anywhere]">
          <Check size={16} className="shrink-0" />
          {notice}
        </p>
      )}
      <section className="panel min-w-0 divide-y divide-white/[.08]">
        <header className="flex flex-wrap items-center justify-between gap-3 p-5">
          <h2 className="font-semibold">
            Profiles <span className="muted ml-1 text-sm font-normal">{results.length}</span>
          </h2>
          {!!results.length && (
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {campaigns.length ? (
                <>
                  <select
                    className="field w-full sm:max-w-52"
                    aria-label="Target campaign"
                    disabled={importing}
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      setPermission(false);
                    }}
                  >
                    <option value="">Choose draft</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.status.toLowerCase()}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn primary"
                    onClick={addSelected}
                    disabled={
                      running || importing || !target || !selectedValid.length || (!demo && !permission)
                    }
                  >
                    {importing
                      ? "Importing…"
                      : selectedValid.length
                        ? "Import " + selectedValid.length
                        : "Import"}{" "}
                    <ArrowRight size={15} />
                  </button>
                </>
              ) : (
                <Link href="/campaigns/new" className="btn">
                  Create a draft <ArrowRight size={15} />
                </Link>
              )}
            </div>
          )}
        </header>
        {!results.length ? (
          <div className="flex flex-col items-center gap-3 px-5 py-14 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-violet-400/10 text-violet-300">
              <Users size={23} />
            </span>
            <h3 className="text-sm font-medium">
              {running ? "Searching for profiles…" : searched ? "No profiles returned" : "No profiles yet"}
            </h3>
            <p className="muted max-w-sm text-[13px]">
              Results appear here with editable email addresses and profile links.
            </p>
          </div>
        ) : (
          <>
            <label className="muted flex items-center gap-3 px-5 py-3 text-[13px]">
              <input
                type="checkbox"
                disabled={running || importing || !valid.length}
                checked={allSelected}
                onChange={() => {
                  setPermission(false);
                  setSelected(allSelected ? new Set() : new Set(valid));
                }}
              />
              Select all with valid email ({valid.length})
            </label>
            {!demo && !!campaigns.length && !!selectedValid.length && (
              <label className="flex items-center gap-3 px-5 py-3 text-[13px]">
                <input
                  type="checkbox"
                  checked={permission}
                  disabled={importing || running}
                  onChange={(event) => setPermission(event.target.checked)}
                />
                I have permission to contact everyone selected. Importing saves them to a draft.
              </label>
            )}
            {results.map((result, i) => {
              const validAddress = validEmail(result.email?.trim() || "");
              return (
                <div
                  key={result.username}
                  className="grid min-w-0 items-center gap-3 px-5 py-4 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(240px,35%)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={validAddress && selected.has(i)}
                      disabled={running || importing || !validAddress}
                      aria-label={"Select " + result.username}
                      onChange={() => {
                        setPermission(false);
                        const next = new Set(selected);
                        if (next.has(i)) next.delete(i);
                        else next.add(i);
                        setSelected(next);
                      }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-medium">
                        {result.platform === "instagram" ? (
                          <Instagram size={15} className="shrink-0 text-pink-300" />
                        ) : (
                          <Music2 size={15} className="shrink-0 text-cyan-300" />
                        )}
                        <span className="truncate">@{result.username}</span>
                        {/^https?:\/\//i.test(result.url) && (
                          <a
                            href={result.url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={"Open profile for " + result.username}
                            className="muted shrink-0"
                          >
                            <ExternalLink size={14} />
                          </a>
                        )}
                      </div>
                      <p className="muted mt-1 line-clamp-2 text-[13px] [overflow-wrap:anywhere]">
                        {result.description || result.title}
                      </p>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <input
                      type="email"
                      className="field w-full"
                      disabled={running || importing}
                      placeholder="Add an email to select"
                      value={result.email ?? ""}
                      aria-label={"Email for " + result.username}
                      onChange={(event) => {
                        const email = event.target.value;
                        setPermission(false);
                        setResults((previous) =>
                          previous.map((profile, index) => (i === index ? { ...profile, email } : profile)),
                        );
                      }}
                    />
                    {result.email && !validAddress && (
                      <span className="mt-1 block text-xs text-amber-300">
                        Enter a valid address to import.
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </section>
    </>
  );
}
