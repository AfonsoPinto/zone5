// Zone5 · treinador IA (Google Gemini, plano gratuito)
// Recebe o contexto do plano e de uma prova e devolve recomendações em texto.
// Segredos (Edge Functions → Secrets): GEMINI_API_KEY (obrigatório), GEMINI_MODEL (opcional).
// Limite: 8 análises por pessoa por dia (tabela ai_usage).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "content-type": "application/json" } });
const DAILY_LIMIT = 8;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await admin.auth.getUser(token);
  const user = u?.user;
  if (!user) return json({ error: "auth" }, 401);

  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) return json({ error: "not configured" }, 503);

  // limite diário por pessoa
  const day = new Date().toISOString().slice(0, 10);
  const { data: use } = await admin.from("ai_usage").select("n").eq("user_id", user.id).eq("day", day).maybeSingle();
  if ((use?.n ?? 0) >= DAILY_LIMIT) return json({ error: "limit" }, 429);

  let body: { kind?: string; ctx?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const ctx = body.ctx ?? {};
  const ctxStr = JSON.stringify(ctx).slice(0, 12000);
  const en = (ctx as { lang?: string }).lang === "en";

  const kind = ["review", "workout", "plan", "reschedule"].includes(body.kind ?? "") ? body.kind as string : "race";
  const base = en
    ? `You are an experienced coach for running, HYROX and strength training inside the Zone5 app. The app's own training engine builds and adapts the plan; you do NOT rewrite it, you advise. Use only the JSON context (athlete, recent workouts, lifts, upcoming weeks, races). Be specific with numbers (paces, times, kg, reps) when the data supports it, honest when something looks off, and never give medical advice. Write in British English, friendly and direct, max 170 words (unless the task says otherwise), short bullet points starting with "- ", no headings.`
    : `És um treinador experiente de corrida, HYROX e treino de força dentro da app Zone5. O motor da app monta e adapta o plano; tu NÃO o reescreves, aconselhas. Usa só o contexto em JSON (atleta, treinos recentes, exercícios de ginásio, próximas semanas, provas). Sê concreto com números (ritmos, tempos, kg, repetições) quando os dados o permitirem, honesto quando algo não bate certo, e nunca dês conselhos médicos. Escreve em português de Portugal (tu, nunca você), simpático e direto, no máximo 170 palavras (salvo indicação na tarefa), tópicos curtos começados por "- ", sem títulos.`;
  const task = {
    race: en
      ? `Task: advice for THIS race (running or HYROX): realistic target and pacing (for HYROX also running pace between stations and which stations to manage), how the coming weeks should go and key sessions, taper/race-week/race-day tips, recovery after and how it fits other races. Flag races too close together.`
      : `Tarefa: conselhos para ESTA prova (corrida ou HYROX): objetivo realista e estratégia de ritmo (no HYROX, também o ritmo da corrida entre estações e que estações gerir), como devem correr as próximas semanas e as sessões-chave, afinação, semana e dia da prova, recuperação depois e como encaixa com as outras provas. Avisa se houver provas demasiado juntas.`,
    review: en
      ? `Task: review the athlete's recent training across all their sports (running, gym, HYROX): 2 things going well, 2–3 things to improve (e.g. too fast on easy days, stalled lifts, missed sessions, imbalance), and the focus for the next 2 weeks.`
      : `Tarefa: analisa os treinos recentes do atleta em todas as modalidades (corrida, ginásio, HYROX): 2 coisas a correr bem, 2–3 a melhorar (ex.: fáceis demasiado rápidos, exercícios estagnados, treinos falhados, desequilíbrios) e o foco para as próximas 2 semanas.`,
    plan: en
      ? `Task: review the last ~3 weeks against ALL the athlete's goals (main goal, every upcoming race with its priority A/B/C, and side sports like gym/HYROX/running). First write max 120 words of feedback as "- " bullets: what's going well, what worries you (fatigue, missed sessions, paces too fast/slow, stalled lifts, races too close), and the focus now.
Then write a line with exactly ###JSON### followed by ONE JSON object {"proposals":[...]} with 0 to 4 changes to UPCOMING workouts, only if the data justifies them (an empty list is fine). Allowed actions only:
{"action":"lighten","date":"YYYY-MM-DD","why":"..."} lighter version of that workout (any sport);
{"action":"easy","date":"YYYY-MM-DD","why":"..."} turn a quality run into an easy run;
{"action":"rest","date":"YYYY-MM-DD","why":"..."} skip that workout;
{"action":"volume_week","week_start":"YYYY-MM-DD","pct":-30..10,"why":"..."} scale a week's volume;
{"action":"paces","delta":-1.5..1.5,"why":"..."} adjust the fitness index (VDOT) used for all paces;
{"action":"race_prio","race_id":"...","prio":"A|B|C","why":"..."} change a race's priority.
{"action":"move","date":"YYYY-MM-DD","to":"YYYY-MM-DD","why":"..."} move a workout to another day.
Use only dates/ids from "upcoming" and "goals.races". Keep "why" under 15 words. No text after the JSON.`
      : `Tarefa: analisa as últimas ~3 semanas face a TODOS os objetivos do atleta (objetivo principal, cada prova futura com a prioridade A/B/C, e modalidades extra como ginásio/HYROX/corrida). Primeiro escreve no máximo 120 palavras de feedback em tópicos "- ": o que está a correr bem, o que te preocupa (cansaço, treinos falhados, ritmos rápidos/lentos demais, exercícios estagnados, provas demasiado juntas) e o foco agora.
Depois escreve uma linha exatamente com ###JSON### seguida de UM objeto JSON {"proposals":[...]} com 0 a 4 alterações aos PRÓXIMOS treinos, só se os dados o justificarem (lista vazia é válida). Só estas ações:
{"action":"lighten","date":"AAAA-MM-DD","why":"..."} versão mais leve desse treino (qualquer modalidade);
{"action":"easy","date":"AAAA-MM-DD","why":"..."} trocar um treino de qualidade de corrida por fácil;
{"action":"rest","date":"AAAA-MM-DD","why":"..."} saltar esse treino;
{"action":"volume_week","week_start":"AAAA-MM-DD","pct":-30..10,"why":"..."} ajustar o volume de uma semana;
{"action":"paces","delta":-1.5..1.5,"why":"..."} ajustar o índice de forma (VDOT) usado em todos os ritmos;
{"action":"race_prio","race_id":"...","prio":"A|B|C","why":"..."} mudar a prioridade de uma prova.
{"action":"move","date":"AAAA-MM-DD","to":"AAAA-MM-DD","why":"..."} mudar um treino de dia.
Usa só datas/ids que estejam em "upcoming" e "goals.races". "why" com menos de 15 palavras, em português. Nada depois do JSON.`,
    reschedule: en
      ? `Task: the athlete can't do the workout in "missed" on its day. Decide the best fix given the whole plan ("upcoming"), all goals and races (priorities A/B/C), recent load/effort and check-ins: move it (the app's default is "appOption.tomorrow"), swap it with another day, shorten it, turn it easy, or just skip it. Avoid two hard sessions back to back and protect race weeks. First write max 70 words: your recommendation and why, as "- " bullets.
Then a line with exactly ###JSON### and ONE JSON object {"proposals":[...]} with 1 to 3 changes using only these actions:
{"action":"move","date":"YYYY-MM-DD","to":"YYYY-MM-DD","why":"..."};
{"action":"rest","date":"YYYY-MM-DD","why":"..."};
{"action":"easy","date":"YYYY-MM-DD","why":"..."};
{"action":"lighten","date":"YYYY-MM-DD","why":"..."}.
Dates must come from "missed" or "upcoming" (move "to" can be any day in the next 2 weeks). "why" under 12 words. Nothing after the JSON.`
      : `Tarefa: o atleta não consegue fazer o treino em "missed" no dia previsto. Decide a melhor solução olhando para o plano todo ("upcoming"), todos os objetivos e provas (prioridades A/B/C), a carga e o esforço recentes e os check-ins: mudar de dia (a opção da app é "appOption.tomorrow"), trocar com outro dia, encurtar, passar a fácil ou simplesmente saltar. Evita dois treinos duros seguidos e protege as semanas de prova. Primeiro escreve no máximo 70 palavras: a tua recomendação e porquê, em tópicos "- ".
Depois uma linha exatamente com ###JSON### e UM objeto JSON {"proposals":[...]} com 1 a 3 alterações, só com estas ações:
{"action":"move","date":"AAAA-MM-DD","to":"AAAA-MM-DD","why":"..."};
{"action":"rest","date":"AAAA-MM-DD","why":"..."};
{"action":"easy","date":"AAAA-MM-DD","why":"..."};
{"action":"lighten","date":"AAAA-MM-DD","why":"..."}.
As datas têm de vir de "missed" ou "upcoming" ("to" pode ser qualquer dia das próximas 2 semanas). "why" com menos de 12 palavras, em português. Nada depois do JSON.`,
    workout: en
      ? `Task: comment on THIS workout compared with what was planned and recent training: what went well, what to adjust next time (pace, effort, weights, reps, recovery). Max 90 words.`
      : `Tarefa: comenta ESTE treino face ao planeado e aos treinos recentes: o que correu bem e o que ajustar no próximo (ritmo, esforço, pesos, repetições, recuperação). Máximo 90 palavras.`,
  }[kind];
  const system = base + "\n" + task;

  // pedidos curtos (comentário a um treino, mudar de dia) vão para o modelo mais rápido e quase sem "pensar"
  const fast = kind === "workout" || kind === "reschedule";
  const env = Deno.env.get("GEMINI_MODEL");
  const models = [...new Set((fast ? ["gemini-flash-lite-latest", "gemini-flash-latest", env] : ["gemini-flash-latest", env, "gemini-flash-lite-latest"]).filter(Boolean) as string[])];
  const payload = (thinking: boolean) => JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: ctxStr }] }],
    generationConfig: { temperature: 0.6, maxOutputTokens: fast ? 1500 : 3000, ...(thinking ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}) },
  });
  // tentativas por ordem (modelo × com/sem "pensar"); se uma não responder, der erro ou vier vazia, passa à seguinte
  const tries: [string, boolean][] = [];
  for (const m of models) { if (!fast) tries.push([m, true]); tries.push([m, false]); }
  const errs: string[] = [];
  const open = async (m: string, thinking: boolean): Promise<Response | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ac = new AbortController(), to = setTimeout(() => ac.abort(), fast ? 15000 : 30000);
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key.trim() },
          body: payload(thinking),
          signal: ac.signal,
        });
        clearTimeout(to);
        if (r.ok && r.body) return r;
        const t = (await r.text()).replace(/\s+/g, " ");
        errs.push(`${m}${thinking ? "" : " (sem thinking)"}: ${r.status} ${t.slice(0, 140)}`);
        if ((r.status === 429 || r.status >= 500) && attempt === 0) { await new Promise((ok) => setTimeout(ok, 1200)); continue; }
        return null;
      } catch (e) {
        clearTimeout(to);
        errs.push(`${m}: ${/abort/i.test(String(e)) ? "sem resposta a tempo" : String(e).slice(0, 120)}`);
        return null;
      }
    }
    return null;
  };
  // abre a primeira que responder antes de começar a enviar, para poder devolver um erro claro
  let k = 0, first: Response | null = null;
  for (; k < tries.length && !first; k++) first = await open(...tries[k]);
  if (!first) {
    console.error("coach: all models failed", errs);
    const lim = errs.length && errs.every((e) => / 429 /.test(e));
    return json({ error: lim ? "limit" : "ai: " + errs.join(" | ").slice(0, 600) }, lim ? 429 : 502);
  }

  await admin.from("ai_usage").upsert({ user_id: user.id, day, n: (use?.n ?? 0) + 1 });

  // reenvia o texto à app à medida que o Gemini o vai escrevendo
  const enc = new TextEncoder(), dec = new TextDecoder();
  const end = Date.now() + 100000; // nunca passar o limite de tempo do Supabase (dava "http 546")
  const pump = async (r: Response, ctrl: ReadableStreamDefaultController<Uint8Array>) => {
    const reader = r.body!.getReader();
    let buf = "", sent = 0, why = "";
    while (true) {
      if (Date.now() > end) { reader.cancel().catch(() => {}); break; }
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let n;
      while ((n = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const j = JSON.parse(line.slice(5));
          const c = j?.candidates?.[0];
          if (c?.finishReason) why = c.finishReason;
          if (j?.promptFeedback?.blockReason) why = j.promptFeedback.blockReason;
          const t = (c?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? "").join("");
          if (t) { ctrl.enqueue(enc.encode(t)); sent += t.length; }
        } catch { /* linha incompleta */ }
      }
    }
    return { sent, why };
  };
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      try {
        let r: Response | null = first, idx = k - 1;
        while (r) {
          const { sent, why } = await pump(r, ctrl);
          if (sent > 0 || Date.now() > end) break;
          errs.push(`${tries[idx][0]}: resposta vazia${why ? " (" + why + ")" : ""}`);
          r = null;
          for (idx++; idx < tries.length && !r && Date.now() < end - 20000; idx++) r = await open(...tries[idx]);
          idx--;
        }
        if (errs.length) console.error("coach:", errs);
      } finally { ctrl.close(); }
    },
  });
  return new Response(stream, { headers: { ...CORS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-cache" } });
});
