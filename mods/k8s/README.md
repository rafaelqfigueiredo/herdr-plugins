# k8s

A pod picker for Herdr.
Open it, pick a context, pick a pod, press Enter, and get a console in a new tab.

![k8s plugin demo](../../docs/k8s/demo.gif)

The recording is a scripted recreation of the popup with mock data, not a capture of a real cluster.
[MP4 version](../../docs/k8s/demo.mp4).

## Requirements

The plugin has no credentials of its own.
It runs `kubectl`, so it works wherever `kubectl get pods` works in a terminal.

- `kubectl` installed and on your `PATH`.
- A kubeconfig with at least one context, either `~/.kube/config` or the files named in `KUBECONFIG`.
  Typical ways to get one:
  - EKS: `aws eks update-kubeconfig --name <cluster>`
  - GKE: `gcloud container clusters get-credentials <cluster>`
  - AKS: `az aks get-credentials -g <group> -n <cluster>`
  - kind, minikube, k3d and Docker Desktop create theirs when the cluster starts.
- Any login helper your kubeconfig calls, such as `aws`, `gke-gcloud-auth-plugin` or `kubelogin`, installed and on your `PATH`.

If a login has expired, the popup shows kubectl's error.
Run `kubectl get pods` once in a terminal to log in again, then reopen the popup.
Browser-based logins cannot finish inside the popup, and the token is cached afterwards.

If your contexts come from `KUBECONFIG` and none appear, make sure the variable is set in the environment Herdr starts from.

## Use

Open it with the command palette ("Kubernetes pods") or bind a key in `~/.config/herdr-app/keys.json`:

```json
"cmd-k": "mod.open:k8s"
```

| Key | Action |
| --- | --- |
| Type | Filter pods by name or status |
| Up, Down | Move the selection |
| Enter | Run the default action for the pod |
| Ctrl+S | Shell (bash, falling back to sh) |
| Ctrl+L | Follow logs |
| Ctrl+E | Describe the pod in a pager |
| Tab, Shift+Tab | Next or previous context |
| `/` | Switch namespace: type to filter the list, Enter selects, Esc goes back |
| Ctrl+N, Ctrl+P | Cycle to the next or previous namespace |
| Ctrl+R | Refresh |
| Esc | Close |

The namespace list shows recently used namespaces first, and each context remembers its own namespace.
Clicking the namespace chip opens the same list.

Every command runs with an explicit `--context` and `-n`, so the picker never changes your global kubectl context.
Contexts matching the production pattern are shown in red and need a second Enter.

## Configure

Everything is optional.
Create `~/.config/herdr-app/k8s.json`, using [k8s.example.json](k8s.example.json) as a starting point.

| Field | Default | Meaning |
| --- | --- | --- |
| `namespace` | `default` | Namespace shown first |
| `production` | `prod` | Case-insensitive regex for production contexts, or `null` to turn the guard off |
| `contexts.hide` | `[]` | Context names to leave out |
| `actions` | `{}` | Your own commands run inside a pod: `label`, `exec` (argument list) and an optional `key` |
| `rules` | `[]` | First rule whose `pod` regex matches decides what Enter does (`default` names an action) |
| `refreshSeconds` | `5` | Refresh interval, at least 2 |

Pods that match no rule open a shell.
A broken file shows one warning line in the popup and the defaults are used.
Custom keys cannot reuse the keys in the table above.
