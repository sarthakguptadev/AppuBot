/**
 * Fast checks asked of a planner, for a model with no check API of its own (an agent the person is signed in to):
 * the same questions as every backend (`heyAppuCheckPrompt`), answered as one JSON object and read by the same strict
 * reader. Slow, so risk is never asked of it: risk stays with the offline rules, which answer at once and only ever
 * ask more. A planner that fails is `DecisionUnavailable`; a reply with no answers is `MalformedDecision`.
 */
import { heyAppuCheckJson, heyAppuCheckPrompt, heyAppuReadCheck } from '@appubot/protocol';
import { decisionText } from '../decider';
import { DecisionUnavailable, MalformedDecision, PlannerError, type Decider, type PlannerModel } from '../contracts';

/** how long a slow check may take (the protocol's `checkMs` is for the fast ones) */
export const SLOW_CHECK_MS = 20_000;

export function plannerDecider(model: PlannerModel, name = `agent:${model.id}`): Decider {
  return {
    name,
    async decide(questions, input, signal) {
      if (questions.some((q) => q.name === 'risk')) throw new DecisionUnavailable(`${model.label} is too slow for the risk check.`);
      const started = Date.now();
      let text = '';
      try {
        const request = { system: heyAppuCheckPrompt(questions), text: decisionText(input) || '(no text)', images: [...(input.images ?? [])].slice(0, 2), maxTokens: 64 + 48 * questions.length };
        for await (const piece of model.plan(request, signal)) text += typeof piece === 'string' ? piece : piece.text;
      } catch (e) {
        if (signal.aborted) throw e;
        throw new DecisionUnavailable(e instanceof PlannerError ? e.message : `${model.label} couldn’t answer.`);
      }
      const json = heyAppuCheckJson(text);
      if (json === undefined) throw new MalformedDecision(`${model.label} answered without its answers.`);
      return heyAppuReadCheck(json, questions, { backend: name, ms: Date.now() - started });
    },
  };
}
