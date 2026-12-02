const BUILTIN_ACTIONS = {
  shell: { label: "shell", args: (pod) => ["exec", "-it", pod, "--", "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"] },
  logs: { label: "logs", args: (pod) => ["logs", "-f", "--tail=200", pod] },
  describe: { label: "describe", args: (pod) => ["describe", "pod", pod], pager: true },
};

export function buildActionTable(custom) {
  const table = { ...BUILTIN_ACTIONS };
  for (const [id, spec] of Object.entries(custom)) {
    table[id] = { label: spec.label, key: spec.key, args: (pod) => ["exec", "-it", pod, "--", ...spec.exec] };
  }
  return table;
}

export function defaultAction(rules, podName) {
  return rules.find((rule) => rule.pod.test(podName))?.action ?? "shell";
}

export function isProduction(pattern, context) {
  return pattern !== null && pattern.test(context);
}

export function shortContextNames(contexts) {
  const prefix = commonDashPrefix(contexts);
  return Object.fromEntries(contexts.map((c) => [c, c.slice(prefix.length) || c]));
}

function commonDashPrefix(names) {
  if (names.length < 2) return "";
  const first = names[0].split("-");
  let n = 0;
  while (n < first.length - 1 && names.every((x) => x.split("-")[n] === first[n])) n++;
  return first.slice(0, n).map((p) => p + "-").join("");
}

export function quote(word) {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}

export function kubectlArgs(context, namespace, args) {
  return ["--context", context, "-n", namespace, ...args];
}

export function shellScript(actions, context, namespace, action, pod) {
  const spec = actions[action];
  const kubectl = ["kubectl", ...kubectlArgs(context, namespace, spec.args(pod))].map(quote).join(" ");
  const pipe = spec.pager ? " | less -R" : "";
  return [
    `${kubectl}${pipe}`,
    "rc=$?",
    `[ $rc -ne 0 ] && { printf '\\n[kubectl exited with %s] press enter to close' "$rc"; read -r _; }`,
    "exit $rc",
  ].join("\n");
}

export function tabSpec({ actions, context, shortContext, namespace, action, pod }) {
  return {
    name: `${shortContext} ${action} ${pod}`,
    argv: ["/bin/zsh", "-lc", shellScript(actions, context, namespace, action, pod)],
  };
}

export function podStatus(pod) {
  if (pod.metadata.deletionTimestamp) return "Terminating";
  const statuses = [...(pod.status.initContainerStatuses ?? []), ...(pod.status.containerStatuses ?? [])];
  for (const s of statuses) {
    if (s.state?.waiting?.reason) return s.state.waiting.reason;
    if (s.state?.terminated && s.state.terminated.reason !== "Completed") return s.state.terminated.reason;
  }
  return pod.status.reason ?? pod.status.phase ?? "Unknown";
}

export function parsePods(json, now = Date.now()) {
  return JSON.parse(json).items.map((pod) => {
    const containers = pod.status.containerStatuses ?? [];
    return {
      name: pod.metadata.name,
      status: podStatus(pod),
      ready: `${containers.filter((c) => c.ready).length}/${pod.spec.containers.length}`,
      restarts: containers.reduce((sum, c) => sum + c.restartCount, 0),
      ageSeconds: Math.max(0, (now - Date.parse(pod.metadata.creationTimestamp)) / 1000),
    };
  });
}

export function sortPods(pods) {
  const rank = (p) => (p.status === "Running" ? 0 : p.status === "Completed" || p.status === "Succeeded" ? 2 : 1);
  return [...pods].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function filterPods(pods, query) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return pods.filter((p) => tokens.every((t) => p.name.toLowerCase().includes(t) || p.status.toLowerCase().includes(t)));
}

export function formatAge(seconds) {
  const units = [["d", 86400], ["h", 3600], ["m", 60]];
  for (const [suffix, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${suffix}`;
  return `${Math.floor(seconds)}s`;
}

export function statusTone(status) {
  if (status === "Completed" || status === "Succeeded") return "quiet";
  if (status === "Running") return "good";
  if (/Pending|ContainerCreating|PodInitializing|Init:|Terminating/.test(status)) return "warn";
  return "bad";
}

export function firstLine(text) {
  return text.trim().split("\n")[0] ?? "";
}

export function keyLabel(key) {
  return key.replace("ctrl-", "⌃").replace("shift-", "⇧").replace("alt-", "⌥").replace("cmd-", "⌘").toUpperCase();
}

export function orderNamespaces(namespaces, { preferred, recent }) {
  const rank = (ns) => {
    const r = recent.indexOf(ns);
    if (r >= 0) return r;
    return ns === preferred ? recent.length : recent.length + 1;
  };
  return [...namespaces].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function filterNamespaces(namespaces, query) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return namespaces.filter((ns) => tokens.every((t) => ns.toLowerCase().includes(t)));
}

export function pushRecent(recent, namespace, limit = 5) {
  return [namespace, ...recent.filter((n) => n !== namespace)].slice(0, limit);
}
