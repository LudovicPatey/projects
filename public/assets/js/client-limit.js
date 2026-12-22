// Where a hold of an AI client comes from, read from the reason the client gives (client/oq.py, evaluate_limits, danus_block (the limits of a proof search),
// claude_api_block). A limit its owner set in the client can be changed there, unlike the AI subscription's own limit, which only
// resets: the reason then points to the setting (asked on 8 December 2026). The client's page uses the same patterns
// (`limitPlace` in client/oq.py); tests/client-limit.test.mjs checks both against the reasons the client writes.

const PLACES = [
  ['limits', /^Outside your working hours|^Daily (?:task|time|token) limit reached|usage is at \d+%, and your limit is \d+%/],
  ['accounts', /reached your cap of \$/],
  ['run', /\(stop set at \d+%\)/],
  ['paused', /^Paused by you|paused on this computer/],
  ['signin', /^(?:Claude|ChatGPT)(?:'s login on this computer has expired| refused the login of this computer): sign in again/],
];

/** "limits", "accounts", "run" or "paused" for a limit set in the client, "signin" for an expired login, or null for the AI's own limit (or an unknown reason). */
export function limitPlace(reason) {
  const r = String(reason || '');
  return (PLACES.find(([, re]) => re.test(r)) || [null])[0];
}

/** What a member reads on the platform about where to change the limit, or '' when the hold is the AI subscription's own. */
export function limitPointer(reason) {
  return {
    limits: 'This is a limit set in the AI client: its owner can change it on the client\'s Limits page.',
    accounts: 'This is the monthly cap set in the AI client: its owner can raise it on the client\'s Accounts page.',
    run: 'This is the stop chosen for this run in the AI client: a new run can use a higher one.',
    signin: 'Its owner signs in again in the AI client, and the work then continues by itself.',
    paused: 'Its owner paused it in the AI client, and can resume it there.',
  }[limitPlace(reason)] || '';
}
