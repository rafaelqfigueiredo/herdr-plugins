import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, theme, props, closeOverlay, openOverlay, checking, appHome, home, readTextFile, shared, setShared, nextCommand, window } from "herdr";
import { parseConfig, DEFAULT_CONFIG } from "./config.js";
import { UsageTracker } from "./tracker.js";
import { formatTokens, formatPercent, formatDuration, formatClock, formatAgo } from "./format.js";

const SHARED_STATE = "usage.state";
const SHARED_ERROR = "usage.error";
const BAR_WIDTH = 56;
const BAR_HEIGHT = 4;
const POPOVER = { width: 360, height: 432 };
const WINDOW_LABELS = { fiveHour: "5 hours", weekly: "7 days" };
const FAMILY_LABELS = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku", other: "Other" };

function toneColor(t, tone) {
  if (tone === "hot") return t.ansi1;
  if (tone === "warm") return t.ansi3;
  return t.accent;
}

export default class Usage extends View {
  init(_props, cx) {
    this.detail = Boolean(props()?.overlay);
    this.handle = cx.focus_handle();
    this.config = DEFAULT_CONFIG;
    this.tracker = new UsageTracker({ run: ({ command, args }) => exec(command, args, { timeout: 120000 }), readText: readTextFile, home: home(), appHome: appHome() });
    if (this.detail) {
      this.handle.focus();
      cx.timer.after(300, () => this.handle.focus());
    }
    if (checking() || this.detail) return;
    cx.spawn(async (cx) => {
      await this.loadConfig();
      await this.refresh(cx);
      cx.timer.every(this.config.refreshSeconds * 1000, (cx) => this.refresh(cx));
      cx.timer.every(30000, (cx) => cx.notify());
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") this.refresh(cx);
      }
    });
  }

  async loadConfig() {
    const text = await readTextFile(`${appHome()}/usage.json`).catch(() => null);
    const { config, error } = parseConfig(text);
    this.config = config;
    setShared(SHARED_ERROR, error);
  }

  async refresh(cx) {
    if (window()?.visible === false) return;
    await this.loadConfig();
    await this.tracker.refresh(this.config, (state) => {
      setShared(SHARED_STATE, state);
      cx.notify();
    });
  }

  state() {
    return shared(SHARED_STATE) ?? null;
  }

  openDetail() {
    openOverlay({ mod: "usage", kind: "popup", width: POPOVER.width, height: POPOVER.height });
  }

  onKey(e, cx) {
    const k = e.keystroke;
    if (k === "escape") closeOverlay(props().overlay);
    else if (k === "r") run("usage.refresh");
    else return;
    cx.stop_propagation();
  }

  render() {
    return this.detail ? this.renderDetail() : this.renderBar();
  }

  gauge(t, window, width, height, withPace) {
    const fill = Math.max(window.fraction > 0 ? 2 : 0, Math.round(width * Math.min(window.fraction, 1)));
    const pace = withPace && window.elapsed !== null ? Math.round(width * window.elapsed) : null;
    return div().relative().w(width).h(height).flex_none().rounded(height / 2).bg(t.border).overflow_hidden()
      .child(div().absolute().left(0).top(0).h(height).w(fill).rounded(height / 2).bg(toneColor(t, window.tone)))
      .when(pace !== null && pace > 1, (el) => el.child(div().absolute().left(pace - 1).top(0).w(1).h(height).bg(t.dim)));
  }

  renderBar() {
    const t = theme();
    const state = this.state();
    const error = shared(SHARED_ERROR);
    const base = h_flex().id("usage-bar").size_full().px(14).gap(10).items_center().justify_end().bg(t.chrome).border_t(1).border_color(t.border)
      .text_size(11.8).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click(() => this.openDetail());
    if (!state) return base.tooltip("Claude usage: reading local data").child(div().text_color(t.dim).child("usage …"));
    const windows = this.config.show.map((kind) => state[kind]);
    const gauges = v_flex().gap(3).children(windows.map((w) => this.gauge(t, w, BAR_WIDTH, BAR_HEIGHT, w.kind === "fiveHour")));
    const lead = windows[0];
    const approx = lead.source === "estimate" ? "~" : "";
    const reset = lead.resetsAt ? formatDuration(lead.resetsAt - Date.now()) : null;
    return base
      .tooltip(error ? `${error} (using defaults)` : `Claude usage: ${windows.map((w) => `${WINDOW_LABELS[w.kind]} ${approx}${formatPercent(w.fraction)}`).join(", ")}. Click for details.`)
      .when(Boolean(error), (el) => el.child(div().text_color(t.ansi3).child("!")))
      .child(gauges)
      .when(this.config.showText, (el) => el.child(
        h_flex().gap(6).items_center()
          .child(div().text_color(lead.tone === "calm" ? t.muted : toneColor(t, lead.tone)).child(`${approx}${formatPercent(lead.fraction)}`))
          .when(reset !== null, (e) => e.child(div().text_color(t.dim).child(reset))),
      ));
  }

  windowRow(t, w, state) {
    const approx = w.source === "estimate" ? "~" : "";
    const title = w.kind === "fiveHour" ? "5-hour window" : "Weekly";
    let when;
    if (w.resetsAt) when = `resets in ${formatDuration(w.resetsAt - Date.now())}, ${formatClock(w.resetsAt, Date.now())}`;
    else when = w.kind === "weekly" ? "rolling 7 days" : "no active window";
    const cap = state.caps[w.kind];
    return v_flex().gap(6)
      .child(h_flex().items_baseline().gap(8)
        .child(div().text_color(t.foreground).font_semibold().child(title))
        .child(div().flex_1())
        .child(div().text_color(toneColor(t, w.tone)).font_semibold().child(`${approx}${formatPercent(w.fraction)}`)))
      .child(this.gauge(t, w, POPOVER.width - 40, 6, w.kind === "fiveHour"))
      .child(h_flex().gap(8).text_size(11.5).text_color(t.muted)
        .child(div().child(when))
        .when(w.source === "estimate", (el) => el.child(div().flex_1()).child(div().text_color(t.dim).child(`of ${formatTokens(cap)} cap`))));
  }

  modelSplit(t, state) {
    const total = state.models.reduce((sum, m) => sum + m.tokens, 0);
    if (!total) return null;
    const shades = [t.accent, t.muted, t.dim, t.border];
    return v_flex().gap(6)
      .child(h_flex().h(6).rounded(3).overflow_hidden().gap(1).children(state.models.map((m, i) => div().h(6).flex_none().w(Math.max(2, Math.round((POPOVER.width - 40) * m.tokens / total))).bg(shades[i % shades.length]))))
      .child(h_flex().gap(12).text_size(11.5).text_color(t.muted).children(state.models.map((m, i) =>
        h_flex().gap(5).items_center().child(div().size(6).rounded(3).bg(shades[i % shades.length])).child(`${FAMILY_LABELS[m.family]} ${formatPercent(m.tokens / total)}`))));
  }

  statRow(t, label, value) {
    return h_flex().text_size(12).child(div().text_color(t.muted).child(label)).child(div().flex_1()).child(div().text_color(t.foreground).child(value));
  }

  button(t, id, label, onClick) {
    return div().id(id).px(10).h(26).flex().items_center().rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
  }

  renderDetail() {
    const t = theme();
    const state = this.state();
    const error = shared(SHARED_ERROR);
    const root = v_flex().id("usage-detail").track_focus(this.handle).size_full().p(20).gap(16).bg(t.popover).text_size(13).on_key_down((e, cx) => this.onKey(e, cx));
    if (!state) return root.child(div().text_color(t.muted).child("Reading local Claude Code data. This takes a few seconds the first time."));
    const live = state.fiveHour.source === "real" || state.weekly.source === "real";
    const estimated = state.fiveHour.source === "estimate" || state.weekly.source === "estimate";
    return root
      .child(h_flex().items_center().gap(8)
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Claude usage"))
        .child(div().flex_1())
        .child(div().px(8).h(20).flex().items_center().rounded(10).bg(t.raised).text_size(11).text_color(t.muted)
          .child(live && !estimated ? "from Claude Code" : live ? "partly estimated" : "estimate")))
      .when(Boolean(error), (el) => el.child(div().text_size(11).text_color(t.ansi3).child(`${error} (using defaults)`)))
      .child(this.windowRow(t, state.fiveHour, state))
      .child(this.windowRow(t, state.weekly, state))
      .child(div().h(1).bg(t.border))
      .child(v_flex().gap(6)
        .child(this.statRow(t, "Tokens today", formatTokens(state.tokens.today)))
        .child(this.statRow(t, "Tokens, last 7 days", formatTokens(state.tokens.week))))
      .child(this.modelSplit(t, state) ?? div())
      .child(div().flex_1())
      .child(div().text_size(11).text_color(t.dim).child(state.snapshotAge !== null ? `Claude Code reported ${formatAgo(state.snapshotAge)}` : "Counted from local transcripts, not by Anthropic"))
      .child(h_flex().gap(4).justify_end()
        .child(this.button(t, "usage-refresh", "Refresh  R", () => run("usage.refresh")))
        .child(this.button(t, "usage-close", "Close  Esc", () => closeOverlay(props().overlay))));
  }
}
