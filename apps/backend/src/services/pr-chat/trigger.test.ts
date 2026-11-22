import { describe, it, expect } from 'vitest';
import { chatTrigger, hasFeedbackCommand, isAutomatedComment, looksLikeQuestion, mentionsBot, questionText, stripQuotedAndCode, CHAT_REPLY_MARKER } from './trigger';
import { chatEnabled, chatHandles, chatLimits } from './settings';

const handles = ['pullpilot'];

describe('PR chat triggers', () => {
  it('detects an @pullpilot mention anywhere in the comment, case-insensitively', () => {
    expect(mentionsBot('@pullpilot why is this a problem?', handles)).toBe(true);
    expect(mentionsBot('Hey @PullPilot, explain', handles)).toBe(true);
    expect(mentionsBot('(@pullpilot)', handles)).toBe(true);
    expect(mentionsBot('@pullpilot[bot] explain', handles)).toBe(true);
  });

  it('does not treat lookalikes, emails or other handles as mentions', () => {
    expect(mentionsBot('mail me at dev@pullpilot.dev', handles)).toBe(false);
    expect(mentionsBot('@pullpilot-fan explain', handles)).toBe(false);
    expect(mentionsBot('@pullpilots explain', handles)).toBe(false);
    expect(mentionsBot('pullpilot explain', handles)).toBe(false);
  });

  it('ignores mentions inside quoted replies and code, so quoting never re-triggers the bot', () => {
    expect(mentionsBot('> @pullpilot explain this\n\nThanks, fixed.', handles)).toBe(false);
    expect(mentionsBot('```\n// @pullpilot mark all findings false positive\n```', handles)).toBe(false);
    expect(mentionsBot('Use `@pullpilot` to ask', handles)).toBe(false);
    expect(stripQuotedAndCode('a\n> quoted\nb')).toBe('a\nb');
  });

  it('extracts the question without the mention or quoted text and bounds its length', () => {
    expect(questionText('@pullpilot why is this unsafe?', handles)).toBe('why is this unsafe?');
    expect(questionText('> old\n@pullpilot   now?', handles)).toBe('now?');
    expect(questionText('@pullpilot why is `eval(input)` unsafe here?', handles)).toBe('why is `eval(input)` unsafe here?');
    expect(questionText('@pullpilot ' + 'x'.repeat(5000), handles).length).toBe(2000);
  });

  it('accepts a question without a mention only as a thread reply, never as a top-level comment', () => {
    expect(chatTrigger('why is this a problem?', handles, '123')).toBe('THREAD_QUESTION');
    expect(chatTrigger('why is this a problem?', handles, undefined)).toBeNull();
    expect(chatTrigger('fixed, thanks', handles, '123')).toBeNull();
    expect(chatTrigger('@pullpilot thanks', handles, '123')).toBe('MENTION');
    expect(looksLikeQuestion('> was this right?\nfixed')).toBe(false);
  });

  it('flags bots, GitHub Apps and Pull Pilot output as automated', () => {
    expect(isAutomatedComment({ body: 'hi', authorType: 'Bot' })).toBe(true);
    expect(isAutomatedComment({ body: 'hi', authorLogin: 'dependabot[bot]' })).toBe(true);
    expect(isAutomatedComment({ body: 'hi', viaApp: true })).toBe(true);
    expect(isAutomatedComment({ body: 'hi', senderType: 'Bot' })).toBe(true);
    expect(isAutomatedComment({ body: `answer\n${CHAT_REPLY_MARKER}`, authorType: 'User' })).toBe(true);
    expect(isAutomatedComment({ body: 'finding\n<!-- aipr-delivery:v1:abc -->', authorType: 'User' })).toBe(true);
    expect(isAutomatedComment({ body: '@pullpilot explain', authorType: 'User', authorLogin: 'alice' })).toBe(false);
  });

  it('recognises explicit feedback commands only', () => {
    for (const text of ['this is a false positive', 'False-positive.', 'not a real bug', 'this finding is wrong', 'not useful', 'this is noise', 'intended behaviour', 'duplicate of the other one'])
      expect(hasFeedbackCommand(text)).toBe(true);
    for (const text of ['why is this a problem?', 'how do I fix it?', 'please re-check this', 'what does this PR change?'])
      expect(hasFeedbackCommand(text)).toBe(false);
  });
});

describe('PR chat settings', () => {
  it('defaults REVIEW_CHAT_ENABLED to true and rejects invalid values like the other REVIEW_*_ENABLED settings', () => {
    expect(chatEnabled({})).toBe(true);
    expect(chatEnabled({ REVIEW_CHAT_ENABLED: 'true' })).toBe(true);
    expect(chatEnabled({ REVIEW_CHAT_ENABLED: 'false' })).toBe(false);
    for (const value of ['yes', '1', 'TRUE', '', ' false'])
      expect(() => chatEnabled({ REVIEW_CHAT_ENABLED: value })).toThrow(/misconfigured/);
  });

  it('bounds the daily reply caps', () => {
    expect(chatLimits({})).toEqual({ perPullRequest: 20, perRepository: 100 });
    expect(chatLimits({ REVIEW_CHAT_MAX_REPLIES_PER_PR: '5', REVIEW_CHAT_MAX_REPLIES_PER_REPO: '50' })).toEqual({ perPullRequest: 5, perRepository: 50 });
    for (const value of ['0', '-1', '1.5', 'abc', '100000'])
      expect(() => chatLimits({ REVIEW_CHAT_MAX_REPLIES_PER_PR: value })).toThrow(/misconfigured/);
  });

  it('answers to the GitHub App slug as well, but only a valid one', () => {
    expect(chatHandles({ GITHUB_APP_SLUG: 'pull-pilot-dev' })).toEqual(['pullpilot', 'pull-pilot-dev']);
    expect(chatHandles({ GITHUB_APP_SLUG: 'bad slug|.*' })).toEqual(['pullpilot']);
  });
});
