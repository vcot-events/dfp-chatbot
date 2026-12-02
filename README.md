# Dialogue for Peace AI Chatbot

An AI-assisted information assistant for UC San Diego’s [Dialogue for Peace](https://transformation.ucsd.edu/our-work/community-belonging-and-dialogue/tritons-belong/dialogue-for-peace/index.html) initiative.

## How it works

- `index.html` contains the UI, sourced program facts, fixed safety responses, and deterministic intent routing.
- A local Node proxy (`server.mjs`) sends approved chat requests to the TritonAI Gateway; the API key stays on the server. No external JavaScript dependency is needed.
- The current default model is `api-glm-5.3-flash`. Change it with `TRITONAI_MODEL` after confirming that the model ID is approved for the deployment.
- The model interprets user questions, spelling and grammar into validated intent/program labels. The interface selects approved published answers; generated model prose is not displayed. AI errors are explicit, with no silent fallback. Messages are sent to the configured model through the proxy.
- Eligibility questions show the published role/employment requirements and dated application information. The assistant never decides whether a person qualifies. Race or other identity attributes are not used to select eligibility answers.
- Only the selected fellowship and a pending question type persist in memory. New chat clears them. There is no profile, analytics, browser storage, or transmission of messages.
- Unknown requests use a fixed fallback. Questions about accommodations or mistreatment use fixed contact responses without invented services, policies, guarantees, or investigations.

## Running and hosting

For public hosting on Render, connect the repository to a Render Web Service using the included `render.yaml` blueprint. Render creates a Docker service, uses `/api/health` as its health check, and asks you to enter the secret `TRITONAI_API_KEY` at deploy time. The service serves both the site and the AI proxy from one public URL.

For UCSD DSMLP deployment, the repository includes the FastAPI app in `app/main.py`, a Dockerfile, a GitHub Actions image build, and a Helm chart under `chart/`. The TritonAI platform team installs `TRITONAI_API_KEY` as a Kubernetes Secret named `dfp-chatbot-secrets`.

Set `TRITONAI_API_KEY` in the hosting environment, then run:

```bash
npm start
```

For local testing, copy `.env.example` and export only the real key in your shell or secret manager:

```bash
export TRITONAI_API_KEY='your-key'
npm start
```

Do not put the key in `index.html`, a public environment file, or client-side JavaScript. Deploying this app requires a backend that can keep `TRITONAI_API_KEY` secret. JavaScript is required in the browser; a noscript notice provides the program link and contact address.

The proxy includes a basic per-IP request limit. By default, each IP can make 20 AI requests every 15 minutes. Set `RATE_LIMIT`, `RATE_LIMIT_WINDOW_MS`, and `TRUST_PROXY` in the hosting environment. Set `TRUST_PROXY=true` only when the app is behind a trusted reverse proxy that sets `X-Forwarded-For`. When the frontend is hosted separately, set `ALLOWED_ORIGIN` to the exact frontend origin.

## Verification

Run `node --test tests/*.test.cjs` with a recent Node.js version (Node 22+).

The suite checks UI controls and reset behavior, program separation, exact equality across 750 identity substitutions, 95 audit prompts repeated five times in two conversation states, and all 21 prompts from the original live audit. Repeating deterministic routing does not estimate statistical bias; exact output checks enforce the tested invariants.

The original model audit and transcripts in `audit/` describe the previous generative version. `audit/IMPLEMENTATION.md` describes the replacement. Neither those baseline failures nor their historic counts are results for the new implementation.

## Updating content

Program facts were checked on **October 27, 2026** against the linked faculty, professional staff, and student staff pages. Replies explicitly label application status as a snapshot; they do not infer future cohorts. The faculty and student information were refreshed during this implementation, including faculty funding timing and the student program’s closed application window.

Edit `PROGRAMS` for sourced facts, `REPLIES` for contact/fallback text, and `classifyIntent` for supported question types. Do not add user text interpolation, arbitrary generated prose, demographic rules, or individual eligibility judgments. Every new intent must map to authored content or a safe fallback. Run the full suite after changes.

Content is source-checked project text, **not a claim of formal institutional approval**. Program owners should review the exact wording and sources before publication and whenever facts change. Fixed responses narrow possible output but do not remove the need to review the content and routing for fairness and accessibility.

## Conversation fixes and verification

The same-origin `/api/chat` contract returns `intent`, `program`, `needsConfirmation`, `engine`, and `model`. Both the Node and FastAPI servers use this contract. Browser-supplied knowledge and history are no longer promoted into system instructions. Uncertain supported questions offer Yes/No bubbles; accepting uses the approved answer without another model request. Reset cancels pending requests and ignores stale results. Metadata dates are small and gray; routine responses do not append the program contact.

Run `npm test`, `python -m unittest discover -s tests -p '*_test.py'`, and `node scripts/audit-10000.cjs`. Python tests require the dependencies in `requirements.txt`. The Python tests and AI adapter/UI tests mock the provider and use a dummy key. The 10,000 audit cases are distinct inputs, including identity substitutions, wording, spacing, reference-number variants and invalid output fields; they are not 10,000 different semantic intents or real model calls. Results are saved in `audit/local-10000-results.json`. Passing local checks does not establish actual model accuracy or guarantee absence of bias. Real Gateway testing and deployment verification remain separate.
