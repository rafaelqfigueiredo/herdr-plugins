import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { exec, run, theme, props, closeOverlay, notify, checking, appHome, readTextFile } from "herdr";
import { parseConfig, DEFAULT_CONFIG } from "./config.js";
import {
  buildActionTable,
  defaultAction,
  isProduction,
  shortContextNames,
  kubectlArgs,
  tabSpec,
  parsePods,
  sortPods,
  filterPods,
  formatAge,
  statusTone,
  firstLine,
  keyLabel,
  orderNamespaces,
  filterNamespaces,
  pushRecent,
} from "./kube.js";

const LAST_KEY = "k8s.last";
const BUILTIN_KEYS = { "ctrl-s": "shell", "ctrl-l": "logs", "ctrl-e": "describe" };

function loadLast() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export default class Pods extends View {
  init(_props, cx) {
    this.config = DEFAULT_CONFIG;
    this.actions = buildActionTable({});
    this.keyActions = { ...BUILTIN_KEYS };
    this.configError = null;
    this.contexts = [];
    this.shortNames = {};
    this.context = null;
    this.namespaces = [];
    this.namespace = loadLast().namespace ?? DEFAULT_CONFIG.namespace;
    this.cache = new Map();
    this.armed = null;
    this.at = 0;
    this.filter = "";
    this.fetchToken = 0;

    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Filter pods…   type / to switch namespace" });
    this.input.on("change", (_e, cx) => {
      const value = this.input.value();
      if (value === this.filter) return;
      this.filter = value;
      this.at = 0;
      this.armed = null;
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.open(null, cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());

    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.loadConfig();
      await this.loadContexts();
      cx.timer.every(this.config.refreshSeconds * 1000, (cx) => this.fetchPods(cx, { quiet: true }));
      this.fetchPods(cx);
      this.loadNamespaces(cx);
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  async loadConfig() {
    const text = await readTextFile(`${appHome()}/k8s.json`).catch(() => null);
    const { config, error } = parseConfig(text);
    this.config = config;
    this.configError = error;
    this.actions = buildActionTable(config.actions);
    this.keyActions = { ...BUILTIN_KEYS };
    for (const [id, spec] of Object.entries(config.actions)) if (spec.key) this.keyActions[spec.key] = id;
  }

  async loadContexts() {
    try {
      const list = await exec("kubectl", ["config", "get-contexts", "-o", "name"]);
      const current = await exec("kubectl", ["config", "current-context"]);
      this.contexts = list.stdout.split("\n").map((s) => s.trim()).filter((c) => c && !this.config.hiddenContexts.includes(c));
      this.shortNames = shortContextNames(this.contexts);
      const remembered = loadLast().context;
      this.context = [remembered, current.stdout.trim(), this.contexts[0]].find((c) => c && this.contexts.includes(c)) ?? null;
      this.namespace = this.rememberedNamespace(this.context);
      if (!this.contexts.length) this.error = "No kubectl contexts found";
    } catch (e) {
      this.error = `kubectl not available: ${e}`;
    }
  }

  loadNamespaces(cx) {
    if (!this.context) return;
    const context = this.context;
    cx.spawn(async (cx) => {
      const r = await exec("kubectl", ["--context", context, "get", "namespaces", "-o", "name"], { timeout: 15000 }).catch(() => null);
      if (!r || r.code !== 0 || context !== this.context) return;
      const found = r.stdout.split("\n").map((s) => s.replace(/^namespace\//, "").trim()).filter(Boolean);
      if (found.length) this.namespaces = found;
      cx.notify();
    });
  }

  cacheKey() {
    return `${this.context}/${this.namespace}`;
  }

  entry() {
    return this.cache.get(this.cacheKey());
  }

  fetchPods(cx, { quiet = false } = {}) {
    if (!this.context) return;
    const key = this.cacheKey();
    const token = ++this.fetchToken;
    if (!quiet) this.cache.set(key, { ...this.cache.get(key), loading: true, error: null });
    cx.spawn(async (cx) => {
      const r = await exec("kubectl", kubectlArgs(this.context, this.namespace, ["get", "pods", "-o", "json"]), { timeout: 30000 }).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
      if (token !== this.fetchToken && !quiet) return;
      if (r.code === 0) {
        this.cache.set(key, { pods: sortPods(parsePods(r.stdout)), loading: false, error: null });
      } else {
        this.cache.set(key, { ...this.cache.get(key), loading: false, error: firstLine(r.stderr) || "kubectl failed" });
      }
      cx.notify();
    });
  }

  rememberedNamespace(context) {
    return loadLast().byContext?.[context] ?? this.config.namespace;
  }

  remember() {
    const last = loadLast();
    const state = {
      context: this.context,
      byContext: { ...last.byContext, [this.context]: this.namespace },
      recent: pushRecent(last.recent ?? [], this.namespace),
    };
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify(state));
    } catch {}
  }

  cycle(list, current, step) {
    return list[(list.indexOf(current) + step + list.length) % list.length];
  }

  switchContext(step, cx) {
    if (this.contexts.length < 2) return;
    this.context = this.cycle(this.contexts, this.context, step);
    this.namespace = this.rememberedNamespace(this.context);
    this.afterTargetChange(cx);
    this.loadNamespaces(cx);
  }

  switchNamespace(step, cx) {
    if (this.namespaces.length < 2) return;
    this.namespace = this.cycle(this.namespaces, this.namespace, step);
    this.afterTargetChange(cx);
  }

  namespaceMode() {
    return this.filter.startsWith("/");
  }

  visibleNamespaces() {
    const ordered = orderNamespaces(this.namespaces, { preferred: this.config.namespace, recent: loadLast().recent ?? [] });
    return filterNamespaces(ordered, this.filter.slice(1));
  }

  setFilter(text) {
    this.filter = text;
    this.input.set_value(text);
  }

  enterNamespaceMode(cx) {
    this.setFilter("/");
    this.at = Math.max(0, this.visibleNamespaces().indexOf(this.namespace));
    this.input.focus();
    cx.notify();
  }

  selectNamespace(namespace, cx) {
    if (!namespace) return;
    this.namespace = namespace;
    this.setFilter("");
    this.afterTargetChange(cx);
  }

  listLength() {
    return this.namespaceMode() ? this.visibleNamespaces().length : this.visiblePods().length;
  }

  afterTargetChange(cx) {
    this.at = 0;
    this.armed = null;
    this.remember();
    this.fetchPods(cx);
    cx.notify();
  }

  visiblePods() {
    return filterPods(this.entry()?.pods ?? [], this.filter);
  }

  production() {
    return isProduction(this.config.production, this.context ?? "");
  }

  actionFor(pod) {
    return defaultAction(this.config.rules, pod.name);
  }

  open(action, cx) {
    if (this.namespaceMode()) return this.selectNamespace(this.visibleNamespaces()[this.at], cx);
    const pod = this.visiblePods()[this.at];
    if (!pod || !this.context) return;
    const chosen = action ?? this.actionFor(pod);
    const armKey = `${this.cacheKey()}/${pod.name}/${chosen}`;
    if (this.production() && this.armed !== armKey) {
      this.armed = armKey;
      cx.notify();
      return;
    }
    this.remember();
    this.close();
    const spec = tabSpec({ actions: this.actions, context: this.context, shortContext: this.shortNames[this.context], namespace: this.namespace, action: chosen, pod: pod.name });
    run("tab.new", { ...spec, focus: true });
    notify({ title: `${this.actions[chosen].label}: ${pod.name}`, body: `${this.shortNames[this.context]} / ${this.namespace}`, level: this.production() ? "warning" : "info", timeout: 2500 });
  }

  onKey(e, cx) {
    const k = e.keystroke;
    const count = this.listLength();
    const action = this.namespaceMode() ? undefined : this.keyActions[k];
    if (k === "escape" && this.namespaceMode()) {
      this.setFilter("");
      this.at = 0;
      cx.stop_propagation();
      return cx.notify();
    }
    if (k === "escape") return this.close();
    if (action) this.open(action, cx);
    else if (k === "down" || k === "ctrl-j") this.at = count ? (this.at + 1) % count : 0;
    else if (k === "up" || k === "ctrl-k") this.at = count ? (this.at + count - 1) % count : 0;
    else if (k === "tab") this.switchContext(1, cx);
    else if (k === "shift-tab") this.switchContext(-1, cx);
    else if (k === "ctrl-n") this.switchNamespace(1, cx);
    else if (k === "ctrl-p") this.switchNamespace(-1, cx);
    else if (k === "ctrl-r") this.fetchPods(cx);
    else return;
    if (!action) this.armed = null;
    this.scroll.scroll_to_item(this.at);
    cx.stop_propagation();
    cx.notify();
  }

  contextChip(t, context, index) {
    const active = context === this.context;
    const prod = isProduction(this.config.production, context);
    const tone = prod ? t.ansi1 : t.accent;
    return h_flex()
      .id(`ctx-${index}`)
      .px(10)
      .h(26)
      .items_center()
      .gap(6)
      .rounded(13)
      .border_1()
      .border_color(active ? tone : t.border)
      .text_size(12)
      .cursor_pointer()
      .when(active, (el) => el.bg(tone).text_color("#ffffff").font_semibold())
      .when(!active, (el) => el.text_color(prod ? t.ansi1 : t.muted).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        this.context = context;
        this.afterTargetChange(cx);
        this.loadNamespaces(cx);
      })
      .child(this.shortNames[context] ?? context);
  }

  namespaceChip(t) {
    return h_flex()
      .id("ns-chip")
      .px(10)
      .h(26)
      .items_center()
      .gap(6)
      .rounded(13)
      .bg(t.raised)
      .text_size(12)
      .text_color(t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.enterNamespaceMode(cx))
      .child(div().text_color(t.dim).child("ns"))
      .child(this.namespace)
      .child(div().text_color(t.dim).text_size(10).child("▾"));
  }

  toneColor(t, tone) {
    return { good: t.ansi2, warn: t.ansi3, bad: t.ansi1, quiet: t.dim }[tone];
  }

  podRow(t, pod, index) {
    const selected = index === this.at;
    const tone = this.toneColor(t, statusTone(pod.status));
    const action = this.actionFor(pod);
    const armed = this.armed === `${this.cacheKey()}/${pod.name}/${action}`;
    return h_flex()
      .id(`pod-${pod.name}`)
      .mx(4)
      .px(10)
      .h(32)
      .flex_none()
      .items_center()
      .gap(10)
      .rounded(7)
      .cursor_pointer()
      .when(selected, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        this.at = index;
        this.open(null, cx);
      })
      .child(div().w(12).flex_none().text_color(tone).child("●"))
      .child(div().flex_1().truncate().text_color(pod.status === "Running" ? t.foreground : t.muted).child(pod.name))
      .when(selected, (el) => el.child(div().text_size(11).text_color(armed ? t.ansi1 : t.accent).child(`↵ ${this.actions[action].label}`)))
      .child(div().w(34).flex_none().text_size(12).text_color(t.dim).child(pod.ready))
      .child(div().w(110).flex_none().truncate().text_size(12).text_color(tone).child(pod.status))
      .child(div().w(28).flex_none().text_size(12).text_color(pod.restarts > 0 ? t.ansi3 : t.dim).child(String(pod.restarts)))
      .child(div().w(34).flex_none().text_size(12).text_color(t.dim).child(formatAge(pod.ageSeconds)));
  }

  message(t, text, color) {
    return div().px(14).py(16).text_size(12.5).text_color(color ?? t.dim).child(text);
  }

  namespaceRow(t, namespace, index) {
    const selected = index === this.at;
    const current = namespace === this.namespace;
    const recent = (loadLast().recent ?? []).includes(namespace);
    return h_flex()
      .id(`ns-${namespace}`)
      .mx(4)
      .px(10)
      .h(32)
      .flex_none()
      .items_center()
      .gap(10)
      .rounded(7)
      .cursor_pointer()
      .when(selected, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.selectNamespace(namespace, cx))
      .child(div().w(12).flex_none().text_color(current ? t.accent : t.dim).child(current ? "✓" : "#"))
      .child(div().flex_1().truncate().text_color(t.foreground).when(current, (d) => d.font_semibold()).child(namespace))
      .when(recent && !current, (el) => el.child(div().text_size(11).text_color(t.dim).child("recent")))
      .when(current, (el) => el.child(div().text_size(11).text_color(t.accent).child("current")));
  }

  namespaceBody(t) {
    const list = this.visibleNamespaces();
    this.at = Math.min(this.at, Math.max(0, list.length - 1));
    if (!this.namespaces.length) return [this.message(t, "Loading namespaces…")];
    if (!list.length) return [this.message(t, "No namespace matches")];
    return list.map((ns, i) => this.namespaceRow(t, ns, i));
  }

  body(t) {
    if (this.namespaceMode()) return this.namespaceBody(t);
    if (this.error) return [this.message(t, this.error, t.ansi1)];
    const entry = this.entry();
    if (!entry || (entry.loading && !entry.pods)) return [this.message(t, `Loading pods from ${this.shortNames[this.context] ?? "…"}…`)];
    if (entry.error && !entry.pods) return [this.message(t, `${entry.error}\nIf your session expired, run kubectl once in a terminal to log in again.`, t.ansi1)];
    const pods = this.visiblePods();
    this.at = Math.min(this.at, Math.max(0, pods.length - 1));
    if (!pods.length) return [this.message(t, this.filter ? "No pods match the filter" : `No pods in ${this.namespace}`)];
    return pods.map((pod, i) => this.podRow(t, pod, i));
  }

  hint(t, key, label, onClick) {
    return h_flex()
      .id(`hint-${label}`)
      .gap(5)
      .items_center()
      .px(4)
      .rounded(5)
      .cursor_pointer()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .on_click((_e, cx) => onClick(cx))
      .child(div().px(5).rounded(4).bg(t.raised).text_color(t.muted).child(key))
      .child(label);
  }

  footer(t) {
    if (this.namespaceMode()) {
      return h_flex()
        .px(14)
        .py(8)
        .gap(14)
        .border_t(1)
        .border_color(t.border)
        .text_size(11)
        .text_color(t.dim)
        .child(this.hint(t, "↵", "select namespace", (cx) => this.open(null, cx)))
        .child(this.hint(t, "esc", "back to pods", (cx) => { this.setFilter(""); cx.notify(); }));
    }
    const pod = this.visiblePods()[this.at];
    if (pod && this.armed && this.production()) {
      return h_flex().px(14).py(8).bg(t.ansi1).text_size(12).font_semibold().text_color("#ffffff").child(`PRODUCTION: press Enter again to run on ${pod.name}, any other key cancels`);
    }
    const customHints = Object.entries(this.config.actions).filter(([, spec]) => spec.key).map(([id, spec]) => this.hint(t, keyLabel(spec.key), spec.label, (cx) => this.open(id, cx)));
    return h_flex()
      .px(14)
      .py(8)
      .gap(14)
      .flex_wrap()
      .border_t(1)
      .border_color(t.border)
      .text_size(11)
      .text_color(t.dim)
      .child(this.hint(t, "↵", "open", (cx) => this.open(null, cx)))
      .child(this.hint(t, "⌃S", "shell", (cx) => this.open("shell", cx)))
      .child(this.hint(t, "⌃L", "logs", (cx) => this.open("logs", cx)))
      .child(this.hint(t, "⌃E", "describe", (cx) => this.open("describe", cx)))
      .children(customHints)
      .child(this.hint(t, "⇥", "context", (cx) => this.switchContext(1, cx)))
      .child(this.hint(t, "/", "namespace", (cx) => this.enterNamespaceMode(cx)))
      .child(this.hint(t, "⌃R", "refresh", (cx) => this.fetchPods(cx)));
  }

  render() {
    const t = theme();
    const prod = this.production();
    const entry = this.entry();
    return v_flex()
      .id("k8s")
      .track_focus(this.handle)
      .w_full()
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(
        h_flex()
          .px(14)
          .pt(14)
          .gap(8)
          .items_center()
          .child(div().text_size(15).font_semibold().text_color(t.foreground).mr(6).child("Pods"))
          .children(this.contexts.map((c, i) => this.contextChip(t, c, i)))
          .child(div().flex_1())
          .child(this.namespaceChip(t)),
      )
      .when(prod, (el) => el.child(div().mx(14).mt(10).px(10).py(4).rounded(6).bg(t.ansi1).text_size(11).font_semibold().text_color("#ffffff").child("PRODUCTION")))
      .when(this.configError, (el) => el.child(div().mx(14).mt(10).text_size(11).text_color(t.ansi3).child(`${this.configError} (using defaults)`)))
      .child(
        h_flex().h(36).flex_none().mx(14).my(10).px(10).items_center().rounded(9).border_1().border_color(prod ? t.ansi1 : t.accent).bg(t.background)
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .child(
        v_flex()
          .id("k8s-list")
          .h(340)
          .flex_none()
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .children(this.body(t)),
      )
      .when(entry?.error && entry?.pods, (el) => el.child(div().px(14).py(4).text_size(11).text_color(t.ansi3).child(`Refresh failed, showing cached list: ${entry.error}`)))
      .child(this.footer(t));
  }
}
