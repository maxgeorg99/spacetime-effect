import { Effect, Data, ServiceMap, Layer, Cause, Exit } from "effect";
import { schema, table, t, SenderError } from "spacetimedb/server";
import { TimeDuration } from "spacetimedb";

const spacetimedb = schema({
  person: table(
    { public: true },
    {
      name: t.string(),
    },
  ),
  aiMessage: table(
    { name: "ai_message", public: true },
    {
      user: t.identity(),
      prompt: t.string(),
      response: t.string(),
      createdAt: t.timestamp(),
    },
  ),
});
export default spacetimedb;

export const init = spacetimedb.init((_ctx) => {});

export const onConnect = spacetimedb.clientConnected((_ctx) => {});

export const onDisconnect = spacetimedb.clientDisconnected((_ctx) => {});

export const add = spacetimedb.reducer(
  { name: t.string() },
  (ctx, { name }) => {
    ctx.db.person.insert({ name });
  },
);

export const sayHello = spacetimedb.reducer((ctx) => {
  for (const person of ctx.db.person.iter()) {
    console.info(`Hello, ${person.name}!`);
  }
  console.info("Hello, World!");
});

class HttpFetchError extends Data.TaggedError("HttpFetchError")<{
  cause: unknown;
}> {}

class HttpStatusError extends Data.TaggedError("HttpStatusError")<{
  status: number;
  body?: string;
}> {}

class ParseError extends Data.TaggedError("ParseError")<{
  message: string;
}> {}

class MissingFieldError extends Data.TaggedError("MissingFieldError")<{
  field: string;
}> {}

interface StdbHttpClient {
  fetch(
    url: string,
    options?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      timeout?: ReturnType<typeof TimeDuration.fromMillis>;
    },
  ): { status: number; text(): string; json(): unknown };
}

class StdbHttp extends ServiceMap.Service<StdbHttp, StdbHttpClient>()(
  "StdbHttp",
) {}

const httpPost = (
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeout = 5000,
) =>
  Effect.gen(function* () {
    const http = yield* StdbHttp;

    const response = yield* Effect.try({
      try: () =>
        http.fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          timeout: TimeDuration.fromMillis(timeout),
        }),
      catch: (cause) => new HttpFetchError({ cause }),
    });

    if (response.status < 200 || response.status >= 300) {
      const body = yield* Effect.try({
        try: () => response.text(),
        catch: () => new HttpStatusError({ status: response.status }),
      });
      return yield* Effect.fail(
        new HttpStatusError({ status: response.status, body }),
      );
    }

    const data = yield* Effect.try({
      try: () => response.json(),
      catch: (cause) =>
        new ParseError({ message: `JSON parse failed: ${String(cause)}` }),
    });

    return data as Record<string, unknown>;
  });

const callOpenAI = (prompt: string, apiKey: string) =>
  Effect.gen(function* () {
    const data = yield* httpPost(
      "https://api.openai.com/v1/chat/completions",
      {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        max_tokens: 1000,
      },
      10_000,
    );

    const choices = data["choices"];
    if (!Array.isArray(choices) || choices.length === 0) {
      return yield* Effect.fail(new MissingFieldError({ field: "choices" }));
    }

    const content = (choices[0] as Record<string, unknown>)?.["message"];
    const text = (content as Record<string, unknown>)?.["content"];

    if (typeof text !== "string" || text.length === 0) {
      return yield* Effect.fail(
        new MissingFieldError({ field: "choices[0].message.content" }),
      );
    }

    return text;
  });

export const askAi = spacetimedb.procedure(
  { prompt: t.string(), apiKey: t.string() },
  t.string(),
  (ctx, { prompt, apiKey }) => {
    const httpLayer = Layer.succeed(StdbHttp, ctx.http);
    const appLayer = httpLayer;

    let aiResponse = "";

    const program = Effect.gen(function* () {
      const response = yield* callOpenAI(prompt, apiKey);
      return response;
    });

    const exit = Effect.runSyncExit(program.pipe(Effect.provide(appLayer)));

    if (Exit.isFailure(exit)) {
      const cause = exit.cause;

      if (Cause.hasFails(cause)) {
        const failReason = cause.reasons.find(Cause.isFailReason);
        if (failReason) {
          const error = failReason.error;
          switch (error._tag) {
            case "HttpFetchError":
              throw new SenderError(
                `Network error calling AI API: ${String(error.cause)}`,
              );
            case "HttpStatusError":
              throw new SenderError(
                `AI API returned HTTP ${error.status}: ${error.body ?? ""}`,
              );
            case "ParseError":
              throw new SenderError(
                `Failed to parse AI response: ${error.message}`,
              );
            case "MissingFieldError":
              throw new SenderError(
                `Unexpected AI response shape, missing: ${error.field}`,
              );
            default:
              throw new SenderError("Unknown AI error");
          }
        }
      }

      if (Cause.hasDies(cause)) {
        const dieReason = cause.reasons.find(Cause.isDieReason);
        throw new SenderError(`Unexpected error: ${String(dieReason?.defect)}`);
      }

      throw new SenderError("Procedure failed");
    }

    aiResponse = exit.value;

    ctx.withTx((tx) => {
      tx.db.aiMessage.insert({
        user: ctx.sender,
        prompt,
        response: aiResponse,
        createdAt: ctx.timestamp,
      });
    });

    return aiResponse;
  },
);
