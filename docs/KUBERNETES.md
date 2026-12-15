# Deployment on Kubernetes (GKE)

ArcTrac's four containers run as Deployments in a Google Kubernetes Engine cluster in
the team project `arctrac-team`. The cluster uses what the Cloud Run deployment
([`DEPLOYMENT.md`](DEPLOYMENT.md)) already set up: the same images in Artifact Registry,
the same Cloud SQL database, the same bucket and the same secrets. Both deployments can
run side by side on the same data, and accounts created on one work on the other.
The Cloud Run services were taken down on 15 December 2026, so the cluster is the only
deployment running; nothing it uses was removed.

```
browser
   │  HTTPS, access code (code page + cookie, or X-Access-Code header)
   ▼
Google Cloud load balancer (Ingress arctrac, reserved address arctrac-ip, managed certificate)
   ▼
arctrac-frontend  2 pods   gateway: serves the React app, checks the code, proxies /api
   ▼
arctrac-backend   1 pod    FastAPI /api/v1 ──▶ Cloud SQL arctrac-db (through the Cloud SQL Auth Proxy sidecar)
   │        │                              └─▶ disk arctrac-videos (20 GiB, mounted at /data/videos)
   │        ▼
   │     arctrac-agent  1 pod   ──▶ Vertex AI: Gemini, embeddings, ranking; Cloud SQL (sidecar)
   ▼
arctrac-cv        1 to 3 pods   MediaPipe pose, movement checks

jobs, once per deploy: arctrac-seed (tables, demo patient and plan),
                       arctrac-literature-sync (RAG index from gs://arctrac-team-app/literature)
```

| Object | File | Notes |
|---|---|---|
| Namespace `arctrac`, settings, the script that reads secrets | [`deploy/k8s/base.yaml`](../deploy/k8s/base.yaml) | one ConfigMap of settings for every pod; nothing secret in it |
| `arctrac-frontend` Deployment, Service, BackendConfig | [`frontend.yaml`](../deploy/k8s/frontend.yaml) | 2 replicas; the load balancer's health check is `/gateway/health` |
| `arctrac-backend` Deployment, Service, video disk | [`backend.yaml`](../deploy/k8s/backend.yaml) | 1 replica (see [Known limits](#known-limits)) |
| `arctrac-cv` Deployment, Service | [`cv.yaml`](../deploy/k8s/cv.yaml) | stateless; the service the scaling demonstration scales |
| `arctrac-agent` Deployment, Service | [`agent.yaml`](../deploy/k8s/agent.yaml) | stateless |
| Network policies | [`network.yaml`](../deploy/k8s/network.yaml) | backend answers only the frontend; cv and agent only the backend |
| Ingress and certificate | [`ingress.yaml`](../deploy/k8s/ingress.yaml) | the only way in from outside |
| Seed and literature jobs | [`jobs.yaml`](../deploy/k8s/jobs.yaml) | run again on every deploy; both idempotent |

Three choices worth knowing:

- **Identity.** The nodes run as the service account the Cloud Run services use, so the
  pods reach Cloud SQL, Vertex AI, the bucket and Secret Manager with the grants that
  account already has. No key file and no new IAM binding.
- **Secrets.** The database URL and the access code stay in Secret Manager. An init
  container reads them when a pod starts and puts them on a memory-backed volume; they
  are never copied into a Kubernetes Secret or onto the deployer's machine.
- **Privacy between services.** On Cloud Run the private services demand an ID token.
  In the cluster they are not reachable from outside at all (ClusterIP), and the network
  policies allow only the callers each one has.

## Prerequisites

- The Cloud Run prerequisites of [`DEPLOYMENT.md`](DEPLOYMENT.md#prerequisites): `gcloud`
  signed in with Editor on `arctrac-team`, and `deploy/setup.sh` run once.
- `kubectl`, and the plugin it signs in to GKE with:
  `gcloud components install gke-gcloud-auth-plugin`.
- `uv`, for the model gate the deploy script runs.

On Windows run the scripts from Git Bash, with the path of `gcloud` if the scripts do
not find it: `GCLOUD="/c/.../google-cloud-sdk/bin/gcloud.cmd" bash deploy/k8s/cluster.sh`.

## Deploy

```bash
bash deploy/k8s/cluster.sh    # once: the cluster (about 8 minutes) and its public address
bash deploy/k8s/deploy.sh     # model gate, Cloud Build builds 4 images, jobs, rollout
SKIP_BUILD=1 TAG=<tag> bash deploy/k8s/deploy.sh   # roll out images that are already built
RENDER_ONLY=1 bash deploy/k8s/deploy.sh            # print the manifests, change nothing
```

`deploy.sh` does, in order:

1. Runs the **model gate** ([`ML_WORKFLOW.md`](ML_WORKFLOW.md)). If the pose model the
   CV image serves is below one of its thresholds, the script stops here.
2. Builds the four images with Cloud Build, tagged with the git commit, the CV image
   with the model that passed the gate.
3. Copies `data/literature` to the bucket.
4. Applies the namespace, settings and network policies.
5. Runs the seed and literature jobs and waits for both.
6. Applies the four Deployments and waits for each rollout.
7. Applies the Ingress and prints the addresses.

Settings (project, zone, node size, names) are in [`deploy/config.sh`](../deploy/config.sh)
and can be overridden from the environment, for example `NODE_COUNT=3 bash deploy/k8s/cluster.sh`.

**Address.** The load balancer has a reserved address. The certificate needs a host
name, so by default the app is served at `https://<address>.sslip.io`, a public DNS name
that resolves to the address written in it. Set `DOMAIN=app.example.org` for a domain of
your own (point its A record at the address first). A new load balancer takes about 5
minutes to answer and the certificate 15 to 60 minutes more; until then only `http://`
answers, and a browser gives a page its camera only over HTTPS. Check with
`kubectl -n arctrac get ingress,managedcertificate`.

**Deployed now.** The cluster made on 15 December 2026 serves the app at
<https://34.117.203.25.sslip.io>, behind the access code. It is kept for about five days (to
about 20 December 2026) and then deleted with `bash deploy/k8s/cluster.sh delete`; after
that the address no longer answers.

## Deploying from GitHub

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) runs `deploy.sh` when a
change is merged into `main`. It starts when the CI workflow has passed on that commit,
so a commit that fails a test, the end-to-end run or the model gate is not rolled out.
The images are tagged with the commit, and `kubectl rollout status` fails the job when a
new pod does not become ready, which leaves the old pods serving.

It needs the repository secret `GCP_SA_KEY` ([`ML_WORKFLOW.md`](ML_WORKFLOW.md#setting-up-the-workflow)),
whose service account must also be allowed to deploy: Cloud Build Editor, Artifact
Registry Writer, Kubernetes Engine Developer and Storage Object Admin on the bucket.
Without the secret, or when the cluster does not exist, the workflow says so in a notice
and ends green. It can also be started by hand from the Actions tab.

**First run.** On 15 December 2026 the workflow rolled commit `bf73f98` out to the running
cluster, started by the CI run that had just passed on that commit. In six minutes it ran
the model gate, built the four images, ran the seed and literature jobs and replaced the
pods of the four Deployments; all five pods became ready and the public address answered
afterwards. Those images are tagged `bf73f98-dirty`, although the checkout was clean: the
sign-in step writes a key file into the checkout, and `deploy.sh` took it for an
uncommitted change. The file is ignored since then (`gha-creds-*.json` in
[`.gitignore`](../.gitignore)), so later images carry the plain commit, and the file no
longer goes up with the Cloud Build source.

## Scaling

The frontend, CV and agent services keep no state in the pod, so each can run any number
of replicas. The CV service is the one that needs it: an analysis keeps a CPU busy for
the length of the clip.

```bash
kubectl -n arctrac get deployments                           # before: arctrac-cv 1/1
kubectl -n arctrac scale deployment/arctrac-cv --replicas=3  # scale up
kubectl -n arctrac get pods -l app=arctrac-cv -w             # watch the new pods become Ready
kubectl -n arctrac get deployments                           # arctrac-cv 3/3

kubectl -n arctrac scale deployment/arctrac-cv --replicas=1  # scale down again
kubectl -n arctrac get pods -l app=arctrac-cv                # two pods Terminating, one Running
```

The same works for `deployment/arctrac-frontend` and `deployment/arctrac-agent`. A new
pod receives requests only after its readiness probe passes, and a pod being removed
gets no new requests while it finishes the ones it has, so the app stays up during both
directions. The node pool grows on its own (up to `NODE_MAX`) when the new pods do not
fit on the nodes there are.

### Record of a run

On 15 December 2026 (UTC) the cluster was created, the images of commit `bd52929` were
rolled out, and `arctrac-cv` was scaled from 1 replica to 3 and back to 1.

- [`m5/deploy-run.txt`](m5/deploy-run.txt): the output of `cluster.sh` and `deploy.sh`,
  and the health check answering on the public address.
- [`m5/scaling-run.txt`](m5/scaling-run.txt): the commands above with their output. The
  two new pods were ready 26 seconds after the scale command, one on each node, and the
  Service listed three endpoints. Scaling down left the pod on the second node running.

Scaled up, in the Google Cloud console (Workloads, then the `arctrac-cv` Deployment):

![Workloads page of the cluster: arctrac-cv shows 3/3 pods, agent and backend 1/1, frontend 2/2](m5/k8s-workloads-scaled-up.png)

![arctrac-cv Deployment details: 3 updated, 3 ready, 3 available, and three managed pods running](m5/k8s-cv-3-replicas.png)

Scaled down again:

![Workloads page of the cluster: arctrac-cv back at 1/1 pods](m5/k8s-workloads-scaled-down.png)

![arctrac-cv Deployment details: 1 updated, 1 ready, 1 available, and one managed pod running](m5/k8s-cv-1-replica.png)

The app answering on the cluster's address (the access code page of the gateway):

![ArcTrac's access code page served from the cluster's public address](m5/k8s-app-access-code.png)

## Operating it

```bash
make k8s-status                                            # deployments, pods, ingress, certificate
kubectl -n arctrac logs deployment/arctrac-backend -c backend --tail 50
kubectl -n arctrac logs deployment/arctrac-cv --tail 50
kubectl -n arctrac logs job/arctrac-literature-sync -c sync
kubectl -n arctrac rollout undo deployment/arctrac-cv      # back to the previous image
kubectl -n arctrac rollout restart deployment/arctrac-frontend   # pick up a new access code
bash deploy/k8s/cluster.sh delete                          # remove the cluster and the address
```

Container output also goes to Cloud Logging (`resource.type="k8s_container"` and
`resource.labels.namespace_name="arctrac"`).

**Cost.** Two `e2-standard-4` nodes cost about $0.27 an hour together while the cluster
exists, whether or not anyone uses the app; the load balancer adds about $0.03 an hour.
The cluster does not scale to zero the way Cloud Run does, so delete it when it is not
needed.

## Known limits

- **One backend pod.** Uploaded videos are on a disk that one node mounts at a time, and
  an analysis runs inside the pod that took the upload. A second backend replica needs
  the videos in shared storage first (Cloud Storage through its CSI driver, which needs
  Workload Identity and therefore IAM bindings a project owner must add). The backend
  restarts with a short gap (`strategy: Recreate`) for the same reason.
- **Videos are separate from Cloud Run's.** The Cloud Run backend keeps videos in the
  bucket, the cluster on its own disk. Accounts, sessions and reports are shared through
  the database; the video file of a session exists only where it was uploaded.
- **Certificate on sslip.io.** Issuing depends on a public DNS service and on the
  certificate authority's limits for that shared domain. A domain of the team's own is
  the dependable choice.
- **No rollout on merge yet.** `deploy.sh` is run by a person. A GitHub Actions job that
  runs it after a merge to `main` needs a service account key as a repository secret.
- The limits of the Cloud Run deployment that come from the application itself (demo
  accounts, mail) apply here too: [`DEPLOYMENT.md`](DEPLOYMENT.md#known-limits).
