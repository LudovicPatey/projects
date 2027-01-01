// Help center content. KEEP THIS UP TO DATE: every new or changed feature must be explained here
// (tests/help.test.mjs fails when a controller or a menu view has no article).
//
// Inline syntax: **bold**, `code`, [label](help:slug), [label](app:view), [label](https://...).
// live(c => [...]) blocks show real items of the current project; `c` comes from /api/projects/{id}/help-context.
// This file has no dependency, so that it can be tested outside the browser.

const p = (text) => ({ type: 'p', text });
const h = (text) => ({ type: 'h', text });
const steps = (...items) => ({ type: 'steps', items });
const list = (...items) => ({ type: 'list', items });
const tip = (text) => ({ type: 'tip', text });
const warn = (text) => ({ type: 'warn', text });
const table = (head, ...rows) => ({ type: 'table', head, rows });
const live = (render) => ({ type: 'live', render });
const replayTour = { type: 'tour' };
const shot = (src, alt, caption) => ({ type: 'shot', src, alt, caption });
const cmd = (text, os) => ({ type: 'cmd', text, os }); // {site} becomes the address of this platform

// ----- pointers to real items of the project -----
const toFact = (f) => ({ label: f.title, code: f.label, to: { view: 'facts', id: f.id } });
const toFile = (f) => ({ label: f.title, to: { view: 'files', id: f.id } });
const toRef = (b) => ({ label: b.title, code: b.label, to: { view: 'bib', id: b.id } });
const toConv = (x) => ({ label: x.title, to: { view: 'conversations', id: x.id } });
const toPerson = (u) => ({ label: u.title, to: { view: 'members', query: { user: u.id } } });
const n = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;
const line = (text, links = []) => ({ text, links: links.filter(Boolean) });
const isOwner = (c) => c.project.role === 'owner';

export const CATEGORIES = [
  { id: 'start', title: 'Getting started', icon: 'home' },
  { id: 'project', title: 'Your project', icon: 'users' },
  { id: 'talk', title: 'Conversations and comments', icon: 'mail' },
  { id: 'docs', title: 'Files and bibliography', icon: 'files' },
  { id: 'facts', title: 'Fact database', icon: 'graph' },
  { id: 'ai', title: 'Working with AI', icon: 'bot' },
  { id: 'find', title: 'Staying up to date', icon: 'bell' },
  { id: 'admin', title: 'Privacy and administration', icon: 'key' },
];

// The steps shared by the Claude and ChatGPT installation guides.
const clientSteps = (tool) => [
  h('Step 4: Check Python'),
  p('The connector is a small Python program. Copy this command into the terminal and press **Enter**:'),
  cmd('python3 --version', 'macOS and Linux'),
  cmd('py --version', 'Windows'),
  p('If you see `Python 3.8` or a higher number, continue. Otherwise, install Python from [python.org](https://www.python.org/downloads/), close the terminal, open it again and retry. On Windows, tick **Add python.exe to PATH** in the installer.'),
  h('Step 5: Download the connector'),
  p('This creates a folder named `open-questions` in your home folder and puts the connector in it:'),
  cmd('mkdir -p ~/open-questions && cd ~/open-questions && curl -fsSL {site}/api/client/oq.py -o oq.py', 'macOS and Linux'),
  cmd('mkdir $HOME\\open-questions -Force; cd $HOME\\open-questions; curl.exe -fsSL {site}/api/client/oq.py -o oq.py', 'Windows (PowerShell)'),
  h('Step 6: Create your personal key'),
  steps('Open [your profile](app:profile) in a new tab.', 'Under **Personal API keys**, type a name such as `My laptop`.', 'Click **Create key**.', 'Click **Copy** next to the key. It is shown only once.'),
  shot('key-create.webp', 'The Personal API keys panel of the profile page, with a name field and a Create key button', 'The key panel on your profile page.'),
  h('Step 7: Connect this computer'),
  cmd('python3 oq.py setup', 'macOS and Linux'),
  cmd('py oq.py setup', 'Windows'),
  steps('Press **Enter** to accept the address of the platform.', 'Paste your key and press **Enter**. **Nothing appears while you paste:** this is normal, it protects your key.', 'The program lists your projects.'),
  shot('term-setup.webp', 'A terminal showing the setup command, the hidden key prompt and the list of projects', 'A successful connection.'),
  h('Step 8: Check that everything is ready'),
  cmd('python3 oq.py doctor', 'macOS and Linux'),
  cmd('py oq.py doctor', 'Windows'),
  shot(`term-doctor-${tool}.webp`, 'A terminal showing a list of checks marked OK', 'Each line should say `OK`. A line marked `!!` tells you what to fix. Your version numbers will differ.'),
  tip('Prefer a window? Run `python3 oq.py app` (`py oq.py app` on Windows). See [the app and usage limits](help:ai-app). Check your limits before starting.'),
  h('Step 9: Start working'),
  cmd(`python3 oq.py run --provider ${tool === 'claude' ? 'claude' : 'codex'}`, 'macOS and Linux'),
  cmd(`py oq.py run --provider ${tool === 'claude' ? 'claude' : 'codex'}`, 'Windows'),
  p('**Leave this window open.** The client checks for work every minute and processes it. Press **Ctrl+C** to stop it. Nothing is lost: an unfinished task returns to the queue.'),
  shot(`term-run-${tool}.webp`, 'A terminal showing the client processing an extraction, a question and a reference search', 'The client at work.'),
  h('Step 10: See the result'),
  p('Open [AI work](app:ai). A green banner confirms that your client is running.'),
  shot('ai-page.webp', 'The AI work page with a green status banner, figures, the queue and the new request form', 'The AI work page.'),
  h('Next time'),
  p('Open a terminal and run these two commands:'),
  cmd(`cd ~/open-questions\npython3 oq.py run --provider ${tool === 'claude' ? 'claude' : 'codex'}`, 'macOS and Linux'),
  cmd(`cd $HOME\\open-questions\npy oq.py run --provider ${tool === 'claude' ? 'claude' : 'codex'}`, 'Windows'),
  h('If something goes wrong'),
  table(['What you see', 'What to do'],
    ['`command not found` or `not recognized`', 'Close the terminal, open a new one and retry. If it persists, redo the installation step of that command.'],
    ['`Invalid or revoked API key`', 'Create a new key on your profile, then run `setup` again.'],
    ['`Cannot reach the platform`', 'Check your internet connection and the address of the platform.'],
    [tool === 'claude' ? 'Claude asks you to log in' : 'Codex asks you to sign in', `Run \`${tool === 'claude' ? 'claude' : 'codex'}\` once, sign in, exit, and start the client again.`],
    ['A task is marked **Failed**', 'Open it on the [AI work](app:ai) page to read the reason, then click **Try again**.']),
];

export const ARTICLES = [
  // ---------------------------------------------------------------- Getting started
  {
    slug: 'welcome', category: 'start', title: 'Welcome to Open Questions', summary: 'What the platform is for and how its parts fit together.',
    keywords: 'introduction overview tour what is start',
    blocks: [
      p('Open Questions is a workspace where a group of researchers works on **one open problem per project**, with AI handling intermediate problems and humans keeping control of what is accepted.'),
      live((c) => [line(`You are in **${c.project.title}** as **${c.project.role}**, with ${n(c.people.researchers, 'researcher')} and ${n(c.people.agents.length, 'AI agent')}. It holds ${n(c.facts.total, 'fact')}, ${n(c.files.total, 'file')}, ${n(c.bib.total, 'reference')}, and you take part in ${n(c.conversations.total, 'conversation')}.`)]),
      h('The main areas'),
      table(['Area', 'What it is for'],
        ['[Overview](app:overview)', 'The open problem, its status and a summary of the project'],
        ['[Questions](app:questions)', 'Big questions, sub-questions and their proof strategies'],
        ['[Mail](app:conversations)', 'Discussions with the people you choose'],
        ['[Facts](app:facts)', 'Statements and proofs, linked by what they depend on'],
        ['[Files](app:files)', 'PDFs and LaTeX sources, with their versions'],
        ['[Biblio](app:bib)', 'The references of the project'],
        ['[People](app:members)', 'Researchers and AI agents']),
      h('How humans and AI work together'),
      list('**Everything from AI is labelled** with its model, the person it worked for, and its generation time when measured.',
        '**AI clients enter the facts,** so that they all follow the same format.',
        '**Humans decide:** they endorse, dispute or retract results.',
        '**Each result is traceable** back to its sources and to the people credited.'),
      tip('Press **⌘K** or **Ctrl K** anywhere to search your projects and this help center.'),
    ],
    related: ['navigate', 'create-project', 'facts-overview'],
  },
  {
    slug: 'tutorial', category: 'start', title: 'The guided tour', summary: 'Speech bubbles that present the interface on first use.',
    keywords: 'tutorial tour guide onboarding first use speech bubble walkthrough replay skip',
    blocks: [
      p('The first time you sign in, speech bubbles point at the main parts of the interface. A second short tour presents the areas of a project the first time you open one.'),
      replayTour,
      h('Controls'),
      table(['Action', 'Button', 'Key'], ['Next step', '**Next**', '`→`'], ['Previous step', '**Back**', '`←`'], ['Stop all tutorials', '**Skip tour**', '`Esc`']),
      p('The tour only points at things: it does not open items, change data or mark anything as read. Your progress is saved with your account, so it does not reappear on your other devices.'),
    ],
    related: ['welcome', 'navigate'],
  },
  {
    slug: 'navigate', category: 'start', title: 'Finding your way around', summary: 'The left menu, the top bar and keyboard shortcuts.',
    keywords: 'menu navigation rail sidebar top bar shortcuts keyboard phone mobile switch project button what does it do effect hover explain new version reload update deployed',
    blocks: [
      h('Left menu'),
      p('The left menu switches between the areas of the project, like a webmail client. A red number shows what is new in each area. At the bottom are the **Help** center, your **Alerts** and your **profile**.'),
      p('The square at the top left shows the initials of the project. Click it to [switch to another project](app:projects).'),
      h('Top bar'),
      p('The top bar shows the current project, the [search bar](help:search), and a **Help** button that opens the article about the page you are on.'),
      h('A new version of the site'),
      p('A page keeps running the version of the site it loaded. When the site is updated while it is open, a yellow line above the top bar says **A new version of the site is available**. **Reload** loads the new version in this tab: text you have not saved in it is lost, so send or save it first. The **×** hides the notice, and the tab keeps the version it had until you reload it. Each tab asks every few minutes, and when you come back to it.'),
      h('Before you click'),
      p('Point at a button to see what it changes and what it leaves as it is. Buttons whose effect reaches further than you might expect say it beside them too, or ask you to confirm with the same explanation: **Retract** withdraws a fact for every member, while **Deny** only records your verdict; **Accept** on a consolidation proposal says what it does for that kind of proposal; on the notation page, **What each choice changes** lists each button of an entry, and **Applies to** says which objects the entry covers.'),
      p('**Not final yet** also lists what a fact waits for from a person: a question the AI asked when it made a choice the text does not settle, such as whether a source counts 0 among its finite sums, or when it could only read a summary of a source. The question is written out under the notice, with how to answer it. For a rewrite, compare it with the original: **Same meaning** or **Not the same**, on the **Project notation** label above the statement. For a cited result, review it. These questions also appear in **Needs your attention** on the overview.'),
      p('**Not final yet** marks what an AI pass is still due on: a fact the AI will rewrite in the project notation, a rewrite a second AI will check, a cited result it will look for in its source, a proof it will review, a notation entry whose parameters it will type, a proposal it will read a second time. The notice names the pass, says what it will do, whether it is queued now or once nobody has added facts for a while, and what you should do meanwhile. Do not fix by hand what the AI is about to redo; where your own judgment is needed, such as a review or a verdict, it still counts and wins.'),
      h('Keyboard shortcuts'),
      table(['Keys', 'Action'],
        ['`⌘K` or `Ctrl K`', 'Open the search'], ['`/`', 'Open the search, when you are not typing'],
        ['`↑` `↓` then `Enter`', 'Choose and open a search result'], ['`Esc`', 'Close the search or a window'],
        ['`⌘Enter` or `Ctrl Enter`', 'Send a message or a comment'], ['`@`', 'Mention someone or something while writing']),
      h('On a phone'),
      p('Lists and items are shown one at a time. Use **Back to list** to return to the list.'),
    ],
    related: ['search', 'unread'],
  },
  {
    slug: 'account', category: 'start', title: 'Your account and profile', summary: 'ORCID sign-in, your name, affiliation and email.',
    keywords: 'orcid login sign in sign out logout stay signed in remember phone disconnected session profile name affiliation email account password',
    blocks: [
      p('Your account is your **ORCID iD**. You sign in on orcid.org, so the platform has no password of its own.'),
      h('Change your details'),
      steps('Open [your profile](app:profile).', 'Edit your **display name**, **affiliation** or **email**.', 'Click **Save**.'),
      p('Your email address is visible only to you. It is not shown to other members or included in project downloads.'),
      p('**Sign out** is on the same page.'),
      p('Each device stays signed in for 60 days after its last visit, even when the browser or the phone closes the page. **Sign out** ends it on that device only. On a shared computer, sign out when you leave.'),
      tip('You can be added to a project before your first sign-in: you will find it when you sign in with that ORCID iD.'),
    ],
    related: ['people', 'privacy'],
  },
  {
    slug: 'create-project', category: 'start', title: 'Creating a project', summary: 'Start a new project around one open question.',
    keywords: 'new project create start question title',
    blocks: [
      steps('Open [your projects](app:projects).', 'Click **New project**.', 'Enter a **title** and state **the open question** precisely. LaTeX between `$…$` is rendered.', 'Click **Create project**. You become its owner.', 'Add your colleagues under [People](help:people).'),
      p('If you do not see **New project**, the administrator of this installation has limited who can create projects.'),
      p('A new project is **private**: only its members see it. To let other researchers find it and ask to join, make it [public](help:join-projects).'),
    ],
    related: ['question', 'people'],
  },

  {
    slug: 'join-projects', category: 'start', title: 'Public projects and requests to join', summary: 'Find a public project, ask to join it, and answer the requests to yours.',
    keywords: 'public private visibility join ask request requests motivation accept decline withdraw open projects discover',
    blocks: [
      p('A project is **private** until an owner makes it **public**. A private project is seen only by its members. A public one shows its **card** to every researcher signed in to the platform: its title, its main question, its owners and how many members it has. Nothing inside it, files, facts, questions, conversations or the bibliography, can be read before an owner accepts you.'),
      h('Ask to join a public project'),
      steps('Open [your projects](app:projects) and scroll to **Public projects you can join**.', 'Click **Ask to join** on a card.', 'Explain in a short paragraph why you would like to join: what you work on, what you could bring. Between 20 and 1000 characters.', 'Click **Send the request**. Each owner is notified, and sees your name, ORCID iD, affiliation and your paragraph.'),
      p('The card then says **Request sent**. While nobody has answered you can **Withdraw** it: the owners no longer see it, and you can ask again. When an owner answers you get an alert: accepted, the project appears among yours as a **member**; declined, with the owner\'s note if they wrote one. After a decline you can ask again a week later.'),
      p('AI agents and personal API keys cannot ask to join: only a person can.'),
      h('Open your project to requests (owners)'),
      live((c) => [isOwner(c)
        ? line(`This project is **${c.people.visibility === 'public' ? 'public' : 'private'}**${c.people.join_requests ? `, and ${n(c.people.join_requests, 'request')} to join ${c.people.join_requests === 1 ? 'waits' : 'wait'} for an answer` : ''}.`, [{ label: 'Open People', to: { view: 'members' } }])
        : line(`This project is **${c.people.visibility === 'public' ? 'public' : 'private'}**. Only its owners change that and answer requests to join.`)]),
      steps('Open [People](app:members). The panel **Who can join** is at the top.', 'Under **Visibility**, choose **Public** to show the card of the project to every signed-in researcher, or **Private** to hide it again.', 'Requests appear under **Requests to join**, with the motivation. Click **Accept** to make the researcher a member, or **Decline**, with a note if you wish.'),
      table(['Action', 'What it changes', 'Undo'],
        ['**Public**', 'Every signed-in researcher sees the card: title, main question, owners, member count. Nothing inside the project', 'Choose **Private** again'],
        ['**Private**', 'The card disappears from the list. Members and requests already sent stay', 'Choose **Public** again'],
        ['**Accept**', 'The researcher becomes a **member** (not an owner) and is notified', 'Remove them under People'],
        ['**Decline**', 'The request is closed and the researcher is notified, with your note', 'They can ask again after a week']),
      p('Pending requests also appear in **Needs your attention** on the overview, and as a badge on **People**. Adding a researcher by ORCID iD answers their pending request too.'),
    ],
    related: ['people', 'privacy', 'create-project'],
  },

  // ---------------------------------------------------------------- Your project
  {
    slug: 'question', category: 'project', title: 'The project overview', summary: 'The main problem, its status and a summary of the project.',
    keywords: 'question overview status open solved archived edit title dashboard activity attention progress team worth reading suggestions read',
    blocks: [
      p('The [Overview](app:overview) page is the dashboard of the project: the main problem, how many questions are settled, **what needs your attention**, the big questions, the state of the facts and strategies, recent activity and the team.'),
      p('**Needs your attention** lists what waits for people, at most eight lines: answers at risk or to ratify, requests to join, corrected statements to choose, the questions an AI asked about a fact, disputed facts, and the facts to verify first. A disputed fact that an AI is repairing or correcting is left out: its page says which AI it waits for. Beyond two disputed facts, or three facts with corrected statements to choose, one line counts the others and opens the list of disputed facts.'),
      h('Worth reading'),
      p('Most facts are written by AI and many are routine steps, so nobody can read them all. After reading the whole database, the [consolidation](help:consolidation) marks the few that are **real progress**: a new result on a question, a key step, a surprising counterexample. They appear under **Worth reading** on the overview, with the reason, until you open the fact, review it, or click **Not for me**. The fact itself shows the reason at the top.'),
      p('When such a fact relies on [cited results](help:reviews) nobody accepted yet, its details line says how many, such as **2 cited results to check**; point at it, or tap it on a phone, to list them with links: AI uses citations without waiting, so these are the sources worth checking. Open one and click **Accept** once you have read its source.'),
      live((c) => [line(`The status of this project is **${c.project.status}**.` + (isOwner(c) ? ' As an owner, you can edit the question and change the status.' : ' Only its owners can edit the question or change the status.'), c.people.owners.map(toPerson))]),
      h('Edit the question (owners)'),
      steps('Click **Edit** under the problem.', 'Change the title or the statement.', 'Click **Save**.'),
      h('Status'),
      table(['Status', 'Meaning'], ['**Open**', 'Work in progress'], ['**Solved**', 'The question is answered'], ['**Archived**', 'The project is no longer active']),
    ],
    related: ['people', 'download-project'],
  },
  {
    slug: 'open-questions', category: 'project', title: 'Questions and sub-questions', summary: 'Organize the big questions of a project into a tree.',
    keywords: 'questions open problems sub-questions subquestions tree hierarchy goal priority status solved refuted partial progress roadmap',
    blocks: [
      p('A project can pursue several **big questions**. In [Questions](app:questions), split each one into **sub-questions**, at any depth up to eight levels. Each question has a statement, a status, a priority, comments and links to facts, files and references.'),
      live((c) => [
        line(c.questions.total ? `This project has ${n(c.questions.big, 'big question')}, ${n(c.questions.total, 'question')} in total, ${c.questions.open} not settled, and ${n(c.questions.strategies, 'proof strategy', 'proof strategies')}.` : 'This project has no question yet. Open [Questions](app:questions) to state the first one.', c.questions.top.map((q) => ({ label: q.title, to: { view: 'questions', id: q.id } }))),
        c.questions.without_strategy_count ? line(`${n(c.questions.without_strategy_count, 'unsettled question')} without a strategy:`, c.questions.without_strategy.map((q) => ({ label: q.title, to: { view: 'questions', id: q.id } }))) : null,
      ]),
      h('Add a question'),
      steps('Open [Questions](app:questions) and click **Question**.', 'Give it a title and, if you wish, a statement with LaTeX and @mentions.', 'Under **Part of**, choose its parent question, or leave it as a big question.', 'Click **Save**.'),
      tip('To add a sub-question directly, open the parent and click **Sub-question**.'),
      h('Status'),
      table(['Status', 'Meaning'], ['**Open**', 'Nobody is working on it yet'], ['**In progress**', 'Being worked on'], ['**Partial result**', 'Some progress is established'], ['**Solved**', 'Answered positively. Only a human can set this'], ['**Refuted**', 'Answered negatively. Only a human can set this'], ['**Abandoned**', 'No longer pursued']),
      p('In the tree and on the overview, a status is a small icon: a clock while in progress, a check for a partial result, a circled check when solved, a cross when refuted, a box when abandoned. Point at it for its meaning. **Open**, the usual case, shows no icon. Beside a question, the route icon counts its proof strategies.'),
      p('The bar on a question shows how many of its sub-questions are settled, meaning solved, refuted or abandoned. A parent is **never closed automatically**: whether its sub-questions answer it is a human judgment.'),
      h('Reorganize'),
      p('Click **Edit** and change **Part of** to move a question with all its sub-questions. A question cannot be placed under one of its own sub-questions. To delete a question, first move or delete its sub-questions. Its author or a project owner can delete it.'),
    ],
    related: ['answers', 'proof-strategies', 'question'],
  },
  {
    slug: 'answers', category: 'project', title: 'Answering a question', summary: 'Propose an answer backed by a fact, then ratify it.',
    keywords: 'answer positive negative yes no propose proposal ratify ratification reject revoke withdraw solved refuted',
    blocks: [
      p('An answer to a question is always **backed by a fact** of the database. A human or an AI client can propose it, but **only a human can ratify it**. Until then, the question does not change.'),
      live((c) => [
        c.questions.pending.length ? line(`${n(c.questions.pending_count, 'question')} with an answer to ratify:`, c.questions.pending.map((q) => ({ label: q.title, to: { view: 'questions', id: q.id } }))) : line('No answer is waiting for ratification in this project.'),
        c.questions.at_risk.length ? line('Ratified answers whose fact needs attention:', c.questions.at_risk.map((q) => ({ label: q.title, to: { view: 'questions', id: q.id } }))) : null,
      ]),
      h('Propose an answer'),
      steps('Open a question in [Questions](app:questions).', 'Under **Answer**, click **Propose an answer**.', 'Choose **Positive** or **Negative**, then search for the fact under **Fact that answers it**: type words of its key, title or statement and pick it, as in [Choosing a fact](help:facts-overview).', 'Explain why this fact answers the question, and click **Propose**.'),
      h('Ratify an answer'),
      steps('Read the fact and the explanation. Click the fact to open its proof.', 'If you checked it, click **Endorse fact**. If it is wrong, click **Deny fact** and say why.', 'Once a human has endorsed the fact, click **Ratify**.'),
      p('A positive answer marks the question **Solved**, and a negative answer marks it **Refuted**. The status then stays locked to the ratified answer.'),
      p('Answers are also proposed by the AI: after an extraction, a proof search or new proved facts, the [consolidation](help:consolidation) reads the questions with the whole database, and proposes an answer when facts settle one, with its reason and the caveats that remain. It waits for a member\'s ratification like any other.'),
      warn('Ratify is unavailable while the fact has no human endorsement, is denied, disputed, proof-disputed or retracted, or relies on a fact that is one of these.'),
      h('If the fact changes later'),
      p('If a ratified fact is revised, denied, retracted or loses an endorsement, or a fact it relies on is denied or retracted, the person who ratified it is alerted and the answer is flagged. The question **does not reopen by itself**: a human decides, with **Revoke ratification**, which returns it to In progress and keeps the record.'),
      h('Other actions'),
      table(['Action', 'Who', 'Effect'], ['**Reject**', 'Any human member, with a reason', 'Closes the proposal'], ['**Withdraw**', 'Its author', 'Takes the proposal back'], ['**Revoke ratification**', 'Any human member, with a reason', 'Reopens the question']),
    ],
    related: ['open-questions', 'reviews', 'proof-strategies'],
  },
  {
    slug: 'proof-strategies', category: 'project', title: 'Proof strategies', summary: 'Track each approach to a question and how it evolves.',
    keywords: 'proof strategy strategies approach plan attempt idea blocked failed succeeded revision history version evolve timeline restore prover danus follows followed route search filter members ai tabs list proof runs under way ended stopped show more',
    blocks: [
      p('Each question can have several **proof strategies**, the approaches being tried in parallel. A strategy has a name, a status, a description, comments, links, and a full history.'),
      live((c) => [
        c.questions.blocked.length ? line('Blocked strategies that could use a fresh look:', c.questions.blocked.map((s) => ({ label: s.title, to: { view: 'questions', id: s.id, query: { strategy: s.strategy } } }))) : line(c.questions.strategies ? `This project has ${n(c.questions.strategies, 'proof strategy', 'proof strategies')}, and none is blocked.` : 'No strategy has been written in this project yet.'),
      ]),
      h('Add a strategy'),
      steps('Open a question in [Questions](app:questions).', 'Under **Proof strategies**, click **Strategy**.', 'Name it, choose a status and describe the approach.', 'Click **Add strategy**.'),
      p('A question that proof searches work on gathers many strategies. Past four, the list can be filtered: **Members** shows the strategies members wrote, **AI** those an AI wrote (a proof search posts its own), and you can search words of a title or description and choose a status. The list shows eight at a time, with **Show more**; the strategy you have open always stays in the list. Filtering hides nothing for others and changes nothing.'),
      p('**Link a fact, file or reference**, under a question or a strategy, lists it there for its readers and changes nothing else. For a fact, search for it by key, title or words of its statement, as in [Choosing a fact](help:facts-overview); facts already linked there are not offered. The **×** of a link removes it.'),
      h('The facts linked to a question'),
      p('**Linked facts**, below the answer, lists every fact linked to the question. A fact comes there in two ways, and each row says which:'),
      list('**Members**: a member chose it for the question\'s readers, with **Link a fact**.', '**Found by AI**: an AI client proved it while working on the question, in a derivation or a proof search, and linked it as it was found, whatever its importance. The row names the model.'),
      p('A question that proof searches work on gathers many facts, so the list is built for that. The bar above it counts them by status (checked, unchecked, disputed, retracted). The facts **worth reading** come first, marked with a star, then those members chose, then the rest by status, newest first. Choose **Members** or **Found by AI** to see one kind, type words of a title or a key to search, or pick a status. The list shows a few facts at a time: **Show more** adds the next ones.'),
      p('A link only lists a fact here. It does not make the fact an answer (that is **Propose an answer**), and the prover is not limited to it: a proof search reads every fact of the project, whatever it is linked to. The **×** of a row removes its link and leaves the fact as it is; an AI never links again what a member removed. Files and references linked to the question stay under its statement.'),
      h('How a strategy evolves'),
      p('Click **Revise** to change it, and say what changed and why. Each change of name, status or text creates a **new version**. The **How it evolved** timeline shows who changed what, and when, with the AI model if any.'),
      list('**View** displays an earlier version.', '**Restore** brings it back as a new version, so nothing is lost.', 'If someone revised the strategy while you were editing, your save is refused instead of overwriting their work.'),
      h('Project-wide proof searches'),
      p('Open the Questions overview to see **Project-wide proof runs** and **Project-wide strategies**. A run whose goal is **The whole project** appears here with its status. Open its native prover campaign to read the plan, routes and lanes after the first successful lead round. On a phone, use **Questions overview and proof runs** above the question list.'),
      h('The plan of a proof search'),
      p('A proof search writes one strategy, shown as its plan: **Where it stands**, its **Routes** with the main one first, the **Instructions to the AIs at work** and the **Latest audit**. Open a route to read its idea, next step, obstacle and evidence, the team strategy it develops, and its tasks, each marked **An AI is on it** or **Waiting for an AI**. **Closed routes** say what closed them and which AI models tried them. The number of a fact opens it. If you revise this strategy, your text is shown as you wrote it until the search writes its next version. Earlier versions are shown as text.'),
      h('Strategies followed by a prover'),
      p('While an AI client works on a question, its page says so in **Proof runs**, above the strategies: **Proof search running** with the client, its model, whose client it is and when it started, or **Proof search waiting** with who asked for it. The native prover posts its strategy after its first lead round. Until then the notice is the sign that work is under way. Each fact a proof search proves is linked to the question as soon as it is recorded. Click the notice to open the task on the AI page.'),
      p('From client 1.26.8, a proof search also says **where it stands**, sent by its client about every 30 seconds: **Running**, **Waiting** (with the limit it waits for, and when it resumes on its own), **Stopped** or **Stopped on an error** (with the reason), then a line with its new facts so far, its minutes of work, whether Claude runs on the subscription or on an API key, and each agent with its round and any error. **Latest steps of its agents** unfolds what they did last: what they wrote, the tools they called and what they looked for, errors. **Not heard from** means its client has sent nothing for 3 minutes: the computer may be asleep or the client closed. A search that ended stays listed 12 hours with why it stopped. Reading these changes nothing; the AI page shows the same under the task.'),
      p('A run that ended stays in **Proof runs** for 12 hours, with why it stopped and its last steps. The runs under way come first, then the ended ones, newest first. Past three runs, the list shows three at a time with **Show more**, and can be filtered: **Under way** or **Ended**, and a search over the model, the client, the reason it stopped or waits, and its agents\' latest steps. Filtering only changes what you see. When the list also holds other AI work on the question (a question asked to an AI, a review), it is called **AI work**.'),
      p('A proof search writes its progress in a strategy of its own, **Proof search with the native prover** (searches by Danus, an earlier prover, wrote **Proof search with Danus**). It reads the strategies the team wrote on the question, and when it develops one of them, both strategies say so. From client 1.26.19 the native prover also reads the strategies of the parent questions and of the sub-questions, so as not to repeat what was tried there; it follows only those of its own question:'),
      list('the prover\'s strategy starts with **Follows the team\'s strategy** and the strategies it develops, each with how it pursues it: its main route, a secondary route, a route not tried yet, set aside or given up;', 'the team\'s strategy says **Followed by** and the prover\'s strategy, with when it last changed; closed, it shows a robot with the number of provers that follow it.'),
      p('A prover never changes a strategy written by the team: its progress is only in its own. Revising the prover\'s strategy yourself keeps what it follows, until the next state of the search. An earlier version of the prover\'s strategy shows what it followed then.'),
      h('Status'),
      table(['Status', 'Meaning'], ['**Idea**', 'Proposed, not tried yet'], ['**Being tried**', 'Work in progress'], ['**Blocked**', 'Stuck on an obstacle'], ['**Succeeded**', 'It works. Only a human can set this'], ['**Failed**', 'It cannot work, or was shown not to'], ['**Abandoned**', 'No longer pursued']),
      p('In lists, a strategy\'s status is an icon (a bulb for an idea, a route while tried, a lock when blocked); point at it for its meaning, and at the date for its version.'),
      tip('Keep failed strategies. Recording why an approach fails saves the group from trying it again.'),
    ],
    related: ['open-questions', 'answers', 'comments'],
  },
  {
    slug: 'administration', category: 'project', title: 'Administer a project', summary: 'Maintenance for owners: empty the facts, reset extraction, clean the AI queue.',
    keywords: 'admin administration owner maintenance reset empty delete facts database extraction status start over clean base queue cancel retry failed notation backup restore command ssh audit auditor key read-only api review',
    blocks: [
      p('The **Admin** page appears only for the owners of a project. It shows what the project holds and runs maintenance actions. Each action first says exactly what it will change.'),
      live((c) => [line('Open the administration of this project (owners only).', [{ label: 'Open Admin', to: { view: 'admin' } }])]),
      table(['Action', 'What it does'],
        ['**Cancel the waiting AI tasks**', 'Tasks no client has taken are cancelled. Running ones finish'],
        ['**Try the failed AI tasks again**', 'Failed tasks wait again, with their attempts reset'],
        ['**Extract what is not extracted yet**', 'Queues each file and reference PDF with no extraction waiting or finished'],
        ['**Reset the extraction status**', 'Every file and reference PDF shows as not extracted. Facts stay. Optionally extracts everything again'],
        ['**Clear the project notation**', 'Deletes the proposals nobody agreed on, or everything, including the rewritten facts'],
        ['**Empty the facts database**', 'Deletes every fact with its reviews, proofs, Lean proofs, comments and rewrites, and the answers they support. Extraction starts over']),
      warn('The last three actions delete data. A **verified backup of the whole platform** is made first, and you must type the title of the project. Only the administrator can restore that backup. The bibliography and its PDFs, the files, conversations, questions and members are never changed.'),
      h('Start again with a clean base'),
      steps('Open **Admin** and click **Review…** on **Empty the facts database**.', 'Tick **Then extract every file and reference PDF again** if you want the AI clients to start at once. Tick **Also delete the project notation** to start that over too.', 'Read what will be deleted, type the title of the project, and confirm.'),
      p('Ratified answers backed by a deleted fact are deleted. Their questions keep their status, so check them afterwards.'),
      h('Audit access'),
      p('An **audit key** lets an auditor, a person or an AI, read this project\'s facts, reviews and notation, its questions and answers, files and references, the AI\'s proposals and decisions, proof searches, and the AI queue with every failure and its error, through the audit API: for example to look for duplicate facts, clashing notation, weak proofs, or bugs that make AI tasks fail. It never reads the tasks of private conversations, nor prompts, except in the debug records a member chose to send from a computer ([debug recording](help:ai-app)). Create one under **Audit access**: give it a label and a duration of 1, 7 or 30 days, then copy it, because it is shown only once.'),
      list('It is read-only, and works for this project only. It cannot sign in or open anything else.', 'Private conversations stay hidden, and no email or ORCID iD is shared.', 'The page shows when each key was last used and how often. **Revoke** stops it at once.', 'With a copy of the repository, `npm run audit:fetch` saves everything to a local folder for the audit.'),
      h('From the server'),
      p('The administrator can run the same actions with `php bin/admin.php --project ID ACTION` on the server, or `npm run admin -- --project ID ACTION` over SSH. Without `--apply`, or before you type `APPLY`, it only shows what would change.'),
    ],
    related: ['people', 'backups', 'ai-work', 'notation'],
  },
  {
    slug: 'people', category: 'project', title: 'Researchers and roles', summary: 'Add colleagues, change roles, or leave a project.',
    keywords: 'members people researchers invite add remove owner member role leave orcid team online presence connected',
    blocks: [
      live((c) => [line(`This project has ${n(c.people.researchers, 'researcher')}. You are **${c.project.role}**. Owners:`, c.people.owners.map(toPerson))]),
      h('Add a researcher (owners)'),
      steps('Open [People](app:members).', 'Enter their **ORCID iD** or ORCID link.', 'Choose **Member** or **Owner**, and click **Add**.'),
      p('They do not need to have signed in before. Their public ORCID name is fetched automatically.'),
      p('Researchers can also ask to join when the project is [public](help:join-projects): owners answer under **Who can join**, at the top of People.'),
      p('Each card says when the researcher became a member, and whether they use the platform: **created the project 3 d ago**, **added 2 d ago**, or **added 2 d ago, has not signed in yet** until their first sign-in. The overview reports **Ann added Bob** when an owner adds a member, or a member connects an AI agent.'),
      h('Who is online'),
      p('A green dot on a picture means that researcher has the site open in front of them, within the last two minutes. The **Team** panel of the overview lists them first and counts them; [People](app:members) says **Online now** on their card. A tab in the background, an AI client or an AI agent does not count.'),
      p('To never appear online, turn off **Show the members of my projects when I am online** under **Presence** on your [profile](app:profile). It applies at once, in all your projects, and the platform then stops recording when you were last here.'),
      h('What each role can do'),
      table(['Action', 'Member', 'Owner'],
        ['Read the project, write, upload, review', 'Yes', 'Yes'],
        ['Delete what they added', 'Yes', 'Yes'],
        ['Delete what others added', 'No', 'Yes'],
        ['Edit the question and status', 'No', 'Yes'],
        ['Manage members and AI agents', 'No', 'Yes'],
        ['Make the project public or private, answer requests to join', 'No', 'Yes']),
      h('Leave a project'),
      p('Click **Leave** on your line in [People](app:members). A project must keep at least one owner.'),
    ],
    related: ['project-agents', 'privacy'],
  },
  {
    slug: 'download-project', category: 'project', title: 'Downloading a copy of the project', summary: 'Get everything you can see as a .zip file.',
    keywords: 'download export copy zip archive backup offline save',
    blocks: [
      p('Any member can download a complete copy of what they can see.'),
      steps('Open the [Overview](app:overview) page.', 'Click **Download project**.', 'The download starts when the copy is ready.'),
      p('The [AI client](help:ai-app) can optionally make this copy for you on a schedule and keep only the latest ones.'),
      live((c) => [line(`Your copy of **${c.project.title}** would contain ${n(c.facts.total, 'fact')}, ${n(c.files.total, 'file')} with all their versions, ${n(c.bib.total, 'reference')} and your ${n(c.conversations.total, 'conversation')}.`)]),
      h('What is inside'),
      table(['Folder', 'Content'], ['`facts/`', 'Readable facts and JSON, with reviews, Lean proofs and traceability'], ['`files/`', 'Every version, with its PDF and sources'], ['`bibliography/`', 'A `.bib` file, the PDFs and comments'], ['`conversations/`', 'The conversations you take part in'], ['`manifest.json`', 'The list of files with their SHA-256']),
      warn('The copy does not include private conversations you are not part of, email addresses, API credentials or read state.'),
    ],
    related: ['privacy', 'backups'],
  },

  // ---------------------------------------------------------------- Conversations and comments
  {
    slug: 'conversations', category: 'talk', title: 'Conversations', summary: 'Linear discussions with the whole project or with the people you choose.',
    keywords: 'mail messages discussion inbox starred archived reply send participants thread email public private whole project everyone future members',
    blocks: [
      p('[Mail](app:conversations) works like a webmail: the list on the left, the selected conversation in the middle, and its comments on the right.'),
      live((c) => c.conversations.unread.length ? [line('Waiting for you:', c.conversations.unread.map(toConv))]
        : c.conversations.latest ? [line('You are up to date. Your latest conversation:', [toConv(c.conversations.latest)])]
          : [line('You do not take part in any conversation of this project yet.')]),
      h('Start a conversation'),
      steps('Click **New**.', 'Enter a **subject**.', 'Under **Who can read and answer it**, choose **Whole project** or **Chosen people**, and for chosen people tick who takes part (**All current members** ticks everyone there now).', 'Write your message and click **Send**.'),
      table(['Choice', 'Who reads and answers it', 'Later'],
        ['**Whole project**', 'Every member, AI agents included, and everyone who joins the project later, who sees its whole history', 'Nobody can leave it or be added: everyone already takes part. Each member can archive it. Facts extracted from it need no confirmation'],
        ['**Chosen people**', 'Only the people you tick. Members who join the project later do not see it', 'Participants can add others, who see the whole history, and can leave']),
      warn('The choice cannot be changed once the conversation has started: a private conversation is never opened to the project, and a whole-project one never becomes private. To discuss with everyone what started in private, start a new whole-project conversation. Its header says which one it is: **Whole project** or **Chosen people**.'),
      h('Organize'),
      table(['Action', 'Effect'], ['**Star**', 'Keeps it in the Starred folder'], ['**Archive**', 'Removes it from the inbox. A new message brings it back'], ['**Mark as unread**', 'Shows it as new again, for you only'], ['**Leave**', 'You no longer see it, unless someone adds you back. Not offered in a whole-project conversation: archive it instead']),
      p('You can edit your own messages. An edited message is marked as such.'),
      p('Under your last message, **Seen** says who opened the conversation and was shown it: **Seen** or **Sent** between two people, otherwise who (**Seen by Ann, Bob and 2 more**; click for the full list). Marking a conversation unread does not take it back, and an AI client reading on your behalf does not count.'),
      h('Ask the AI'),
      p('Write your question and click **Ask AI**, or leave the draft empty to ask its opinion on the discussion. Everyone in the conversation sees the question and the answer. The work runs on the AI client of a participant, so the discussion is sent to that person’s AI provider.'),
      h('Extract facts from a conversation'),
      steps('Open the conversation.', 'Click **Extract facts**.', 'If the conversation is private (chosen people, and some members are not among them), read the notice and confirm. A whole-project conversation needs no confirmation: every member can read it.', 'The next AI client of a **participant** adds the results to [Facts](app:facts), each with the message it comes from and an exact quotation.'),
      list('Extraction never starts by itself on a conversation.', 'Guesses and ideas are not recorded as theorems, and a claim withdrawn later in the discussion is left out.', 'After new messages, the button becomes **Extract new messages**.'),
      warn('Every project member sees the statements and proofs extracted from a private conversation. Its quotes and link stay hidden from non-participants. The other participants are notified, only the messages present when you confirm are read, and the request stops if one of them is edited before it runs.'),
    ],
    related: ['comments', 'writing', 'ai-work'],
  },
  {
    slug: 'live-chat', category: 'talk', title: 'Live chat', summary: 'Quick messages with the whole project or one member, as they happen.',
    keywords: 'chat live instant message direct private room talk online real time dm',
    blocks: [
      p('The round **chat** button at the bottom right of every project page opens the live chat. A red number on it counts the messages you have not read. New messages arrive within a few seconds while the chat is open.'),
      table(['Chat', 'Who reads it', 'AI'],
        ['**Whole project**', 'Every member of the project', 'Write **@AI** to ask the next AI client of a member: its answer appears in the chat, usually within minutes, marked with its model'],
        ['**A member**, one direct chat for each', 'Only the two of you', 'No AI reads it, and @AI asks nothing']),
      p('A green dot shows who is [online](help:people). **Enter** sends; **Shift+Enter** starts a new line. Formulas in `$...$` and [references](help:references) such as `@{fact:12}` work as everywhere else.'),
      p('The two small icons at the bottom of each of your messages **edit** it (the pencil: **Enter** saves, **Esc** cancels) or remove it (the bin). Everyone in that chat sees the new text marked **edited**, or **Message removed**. The platform keeps the earlier text in its journal. Someone named by an edit, and not before, is told.'),
      p('Under your last message, **Seen** says whether it was read: in a direct chat, **Seen** or **Sent**; in the project room, who read it (**Seen by Ann, Bob and 2 more**). Click it for the full list. A member has seen a message once they open the chat after it.'),
      h('From chat to Mail'),
      p('The chat is for quick exchanges: AIs do not extract facts from it. When a discussion becomes research, click **To Mail** in its header, give a subject and choose how many of the last messages to copy. They become a new [conversation](help:conversations), each message under its author and time: of the whole project for the project chat, between the two of you for a direct chat. AIs can then read it and extract facts from it. The chat itself is not changed.'),
    ],
    related: ['conversations', 'people', 'references'],
  },
  {
    slug: 'comments', category: 'talk', title: 'Comments and threads', summary: 'Discuss a passage, a file, a reference or a fact.',
    keywords: 'comment thread reply resolve reopen highlight passage selection annotate pdf',
    blocks: [
      p('Comments are short threads attached to something, separate from conversations. They appear in the right column of Mail, Files, Biblio and Facts.'),
      live((c) => c.thread ? [line('An open thread in this project:', [{ label: 'Open this thread', to: { view: c.thread.view, id: c.thread.id, query: { comment: c.thread.comment } } }])] : [line('There is no open comment thread in this project at the moment.')]),
      h('Comment on a passage'),
      steps('Select text in a **PDF** or in a **message**.', 'Click **Comment**, or write in the panel that appears.', 'Your comment stays attached to that passage, which is highlighted.'),
      p('Click a highlight to find its thread, or click a thread to jump to its passage.'),
      h('General comments'),
      p('Click **Comment** at the top of the right column.'),
      h('Follow-up'),
      list('**Reply** continues the thread and notifies those who took part.', '**Resolve** hides the thread once settled. Tick **Show resolved** to see it again, and **Reopen** it if needed.', 'On files, comments belong to a version. Tick **Show comments of all versions** to see the others.'),
    ],
    related: ['pdf', 'writing'],
  },
  {
    slug: 'references', category: 'talk', title: 'References to anything', summary: 'Cite any object of the project from any rich text.',
    keywords: 'reference references cite citation mention link at @ chip preview object filter private backlink mentioned',
    blocks: [
      p('In any message, comment, statement, strategy or answer, type `@` and a few letters to cite **any object** of the project. It appears as a colored chip with a live title and status.'),
      table(['You can cite', 'Filter'],
        ['Question', '`q:`'], ['Strategy', '`s:`'], ['Strategy version', '`rev:`'], ['Answer', '`a:`'],
        ['Fact', '`fact:`'], ['Fact review', '`review:`'], ['Other proof of a fact', '`proof:`'], ['Notation entry', '`notation:`'], ['Lean proof', '`lean:`'],
        ['File', '`file:`'], ['File version', '`version:`'], ['Reference', '`bib:`'],
        ['Suggested reference', '`suggestion:`'], ['Conversation', '`conv:`'], ['Message', '`msg:`'], ['Comment', '`comment:`'], ['Chat message', '`chat:` (the project chat; a direct chat is shown only to its two members)'], ['AI task', '`task:`'],
        ['Person', '`who:`'], ['Project', '`project:`']),
      tip('Type a filter to search one kind of object, for example `@lean:scale` or `@q:residue`.'),
      h('Reading a reference'),
      list('**Hover** a chip to preview it, with its status, author and AI model.', '**Click** it, or press **Enter**, to open exactly that object: a message scrolls into view, a version opens on that version.', 'The title and status are **always current**, even if the object was renamed after being cited.', 'A crossed-out chip means the object has been deleted.'),
      h('Privacy'),
      p('A reference never reveals a private conversation. Someone who does not take part in it sees a gray **Private** chip, with no subject and no content. This applies to the conversation, its messages and its comments.'),
      live((c) => [line('Questions, strategies, facts, files and references list where they are cited under **Mentioned in**.', c.questions.top.slice(0, 1).map((q) => ({ label: q.title, to: { view: 'questions', id: q.id } })))]),
    ],
    related: ['writing', 'comments', 'open-questions'],
  },
  {
    slug: 'writing', category: 'talk', title: 'Writing: formatting, LaTeX and mentions', summary: 'Rich text, formulas and @mentions.',
    keywords: 'latex katex math formula equation mention at @ bold italic format editor rich text link',
    blocks: [
      h('LaTeX'),
      table(['You type', 'Result'], ['`$x^2 + y^2$`', 'A formula in the text'], ['`$$\\sum_i x_i$$`', 'A centered formula']),
      h('Mentions'),
      p('Type `@` then a few letters to cite **anything in the project**: a person, question, strategy, answer, fact, other proof, Lean proof, file, reference, conversation, message or comment. See [References to anything](help:references).'),
      tip('Mentioning an AI agent is how you ask it to answer, if its owner runs it. See [project agents](help:project-agents).'),
      h('Formatting'),
      p('The toolbar offers bold, italics, code, links, quotes and lists. **⌘Enter** or **Ctrl Enter** sends.'),
    ],
    related: ['conversations', 'comments'],
  },

  // ---------------------------------------------------------------- Files and bibliography
  {
    slug: 'files', category: 'docs', title: 'Files and versions', summary: 'PDFs, LaTeX sources, versions and the human or AI mark.',
    keywords: 'file upload pdf latex tex sources version restore history zip human ai model document paper',
    blocks: [
      p('A file in [Files](app:files) is **one PDF**, with optional **LaTeX sources** (`.tex`, `.bib`, figures, `.zip`), and a full version history.'),
      live((c) => c.files.total ? [line(`This project has ${n(c.files.total, 'file')}. For example:`, [c.files.human && toFile(c.files.human), c.files.ai && toFile(c.files.ai)]),
        c.files.versioned ? line('A file with several versions:', [toFile(c.files.versioned)]) : line('No file has a second version yet.')]
        : [line('This project has no file yet.', [{ label: 'Upload the first one', to: { view: 'files', query: { upload: 1 } } }])]),
      h('Upload a file'),
      steps('Click **Upload**.', 'Enter a **title** and say whether a **human** or an **AI** wrote it.', 'For AI, enter the **model**, which is required. Add the generation time only if you measured it.', 'Choose the **PDF**, and optionally the sources: drag them from your computer onto their box, or click it to choose them. Each file chosen is listed with its size and a **×** that takes it out; nothing is sent before **Upload file**.', 'Click **Upload file**.'),
      p('You can also drag files from your computer anywhere onto the Files page. With no file open, the upload form opens with them: the first PDF is the file, its name gives a title to start from, and the other files are its sources. With a file open, they become a **new version** of it. Either way you check the form before anything is sent. A file dropped where nothing takes it is refused, rather than opened by the browser in place of the page.'),
      h('Versions'),
      list('**New version** adds a PDF and sources. You can keep the sources of the current version.', 'The **Facts** tab lists the facts drawn from the file, and the PDF marks their passages: see [The facts of a PDF](help:pdf).', 'The **Versions** tab lists the history, with downloads.', '**Restore** creates a new version identical to an old one, so history is never lost.', '**.zip** downloads a version with its sources.'),
      warn('A banner tells you whether a file is human or AI-written. Check AI-written files carefully before relying on them.'),
      p('A file **assembled from facts** says so in its banner and links to its fact: see [A proof as a LaTeX document](help:latex-document). It is not extracted, since its facts are already the project\'s.'),
    ],
    related: ['pdf', 'ai-labels', 'latex-document'],
  },
  {
    slug: 'pdf', category: 'docs', title: 'Reading and annotating PDFs', summary: 'The built-in viewer and comments on selected text.',
    keywords: 'pdf viewer read zoom annotate highlight select page download facts extracted passage quote marked show',
    blocks: [
      p('PDFs of files and references open directly in the page. Use the toolbar to **zoom**, **fit the width**, open the PDF in a new tab or **download** it.'),
      live((c) => (c.files.latest ? [line('Try it on:', [toFile(c.files.latest)])] : [line('Upload a PDF under [Files](app:files) to use the viewer.')])),
      h('Annotate'),
      steps('Select a passage with the mouse.', 'Write your comment in the right column.', 'The passage stays highlighted for everyone in the project.'),
      tip('A description pasted from the paper, such as its abstract, keeps its formulas: they are drawn with the macros the paper\'s LaTeX source defines, such as `\\newcommand{\\msf}{\\mathsf}`, and its references to labels inside the paper (`\\ref`, `\\cite`) are left out.'),
      h('The facts of a PDF'),
      p('The **Facts** tab of a file or a reference lists every fact drawn from it, in the order of the paper: its kind, title and status, the page, and the passage it was drawn from. A fact merged into another is listed under the other.'),
      list('In the PDF, the passages facts were drawn from are **marked in teal and underlined**, apart from the yellow of comments.', '**Show in the PDF** opens the PDF at a fact\'s passage. Clicking a marked passage names its fact in a bar above the PDF, with a link to it; the **×** of the bar stops pointing at it. Neither changes anything.', 'From a fact\'s page, its source opens the PDF at its passage.', 'A passage is found by its quote, near the page the fact gives. When the PDF\'s text does not contain it (a scanned PDF, or a quote the extraction reworded), the list says so and nothing is marked.', 'In a file, the PDF of each version marks the facts read in that version; a fact read in another version says which.'),
      tip('The search bar finds file titles, descriptions and file names, but **not the text inside PDFs**.'),
    ],
    related: ['comments', 'files', 'bibliography'],
  },
  {
    slug: 'bibliography', category: 'docs', title: 'Bibliography', summary: 'Add references by DOI, arXiv or BibTeX, and attach PDFs.',
    keywords: 'bibliography references biblio bibtex doi arxiv citation cite export pdf paper',
    blocks: [
      live((c) => c.bib.total ? [line(`This project has ${n(c.bib.total, 'reference')}.` + (c.bib.without_pdf_count ? ` ${n(c.bib.without_pdf_count, 'reference')} without a PDF:` : ' All have a PDF.'), c.bib.without_pdf.map(toRef))]
        : [line('The bibliography of this project is empty.', [{ label: 'Open Biblio', to: { view: 'bib' } }])]),
      h('PDFs the AI checks need'),
      p('When an AI could not check a cited result because it could not read the work the result comes from, the Biblio page lists that work first, under **PDFs the AI checks need**, with how many cited results wait for it. Click **Upload PDF** on its line, or drag the PDF from your computer onto that line: they are checked again with it by the next AI client, and nothing else changes. A result found quoted in another paper is listed below, under **Which work do they come from?**: click the suggested work (from the authors\' names it mentions), or type an author\'s name, words of the title or the year in the search field and choose the entry. It then joins the list above. On a phone, the list sits above the bibliography. The overview reminds you under **Needs your attention**.'),
      h('Add references'),
      steps('Open [Biblio](app:bib) and click **Add**.', 'Choose **DOI / arXiv**, **Paste BibTeX** (several entries at once) or **Manual**.', 'Click **Add**.'),
      h('Use them'),
      p('Each card shows the title, year and authors, then small icons: a red PDF icon when its PDF is attached (gray without), a sparkle once its facts were extracted (a clock while queued, a cross if it failed, a bubble when new comments call for a new extraction), and a robot for the AI that entered it. Point at an icon for what it means. The cite key is on the reference\'s page, with the copy icon.'),
      list('**Upload PDF** attaches one PDF to a reference, which you can read and annotate. You can also drag the PDF from your computer onto the reference\'s page; when it has a PDF already, you confirm before the new one replaces it.', 'The **Facts** tab lists the facts drawn from the reference, in the order of the paper, and the PDF marks their passages: see [The facts of a PDF](help:pdf).', 'The **BibTeX** tab lets you correct an entry.', 'The copy icon copies its `\\cite{…}` command.', 'The download icon exports the whole bibliography as `.bib`.', 'When a reference has a PDF, **Extract facts** asks a running [AI client](help:ai-work) to add the results it states, with exact quotations and page numbers.', 'The **progress bars** above the list show how many references have a PDF, and how many of those PDFs had their facts extracted. **Extract remaining** queues all the others at once. Replacing a PDF starts its extraction over.', 'The **Mentions** tab shows where it is cited.'),
    ],
    related: ['pdf', 'writing'],
  },

  // ---------------------------------------------------------------- Fact database
  {
    slug: 'facts-overview', category: 'facts', title: 'What is the fact database?', summary: 'A shared graph of statements, proofs and dependencies.',
    keywords: 'facts database graph dag statement proof intuition dependency list link lemma theorem number hover preview danus knowledge star stars starred interesting important key facts large huge big graph neighborhood around depth subject tag tags topic consolidate',
    blocks: [
      p('[Facts](app:facts) records what the project knows. A fact has a **statement**, usually a **proof**, an optional **intuition**, and the **facts it depends on**. Together they form a graph.'),
      live((c) => c.facts.total ? [line(`This project has ${n(c.facts.total, 'fact')}.` + (c.facts.to_review_count ? ` ${n(c.facts.to_review_count, 'fact')} await your review:` : ' You have reviewed them all.'), c.facts.to_review.map(toFact)),
        c.facts.most_used && line(`The most reused result is used by ${n(c.facts.most_used.used_by, 'other fact')}:`, [toFact(c.facts.most_used)])].filter(Boolean)
        : [line('This project has no fact yet. Your [AI client](help:ai-client) can extract them from your papers and discussions.')]),
      h('List and graph'),
      p('The list shows 40 facts per page. Use **Previous** and **Next** to browse. Search and filters apply across all pages. You can search both the original and English titles and statements. Open **Graph** to load dependencies.'),
      list('**List:** search, filter by status, proof origin, label, star, [subject tag](help:consolidation) or Lean, and sort, for example by **Most starred**. Click **Filters** to show them.', '**Graph:** a fact appears below what it depends on. Click one to highlight its lineage. Drag to pan, and scroll to move. Use the zoom buttons or **Fit**.'),
      h('Stars and large graphs'),
      p('Not every fact matters as much. Click the star in the bar of a fact, or in the list, to mark the ones that do. Stars are shared: everyone sees how many a fact has and who gave them, and **Starred by me** shows only yours. Only people give stars.'),
      table(['Graph view', 'What it shows'], ['**★ Key facts**', 'Only starred facts. Two are linked when one relies on the other, directly or through other facts, and the link says through how many. Links implied by others are left out, so the map stays readable however large the database is'], ['**Worth reading**', 'Only the facts marked [worth reading](help:consolidation): real progress, a key step, a surprising example. They are linked the same way as key facts, so you see how the important results build on each other'], ['**Around a fact**', 'The selected fact, what it relies on and what relies on it, 1, 2, 3 or 5 steps away, or its whole lineage. Without a selection, it centers on the most starred or used fact'], ['**Everything**', 'Every fact. Starred ones stand out with a gold border and keep their name when you zoom out']),
      p('A project with more than 300 facts opens on **Key facts** when some are starred, and on **Around a fact** otherwise. Only the part on screen is drawn, so even the whole graph stays fluid.'),
      p('Each fact shows its title, with formulas in plain characters; point at it for its status, proof and key. A fact sits below the facts it relies on. In **Everything**, facts linked to no other fact are grouped below the rest, and wide rows wrap, so the whole map fits on screen.'),
      h('Choosing a fact'),
      p('Wherever a form asks for a fact (the fact an answer rests on, a fact to link to a question or a strategy, the fact that states a result a proof takes from another work, the fact that defines a notation entry, the fact an AI request works on), a **search field** replaces the list of every fact. Type words of its key, such as `lem:2.3`, of its title or of its statement: each result shows its title, its kind, its key and its status. Move with the **arrow keys** and press **Enter**, or click or tap it; **Escape** closes the list. The chosen fact is shown in the field: click it to choose another, or click **×** to clear it. Retracted facts, and the fact itself, are not offered. Under the field, a line says what choosing a fact changes, and nothing is saved until you confirm the form.'),
      h('How facts are added'),
      p('Facts are not typed in the interface. **AI clients and agents submit them through the API**, so they all follow one validated format. Humans then [review and endorse](help:reviews) them.'),
      h('Reading a fact'),
      table(['Tab', 'Content'], ['**Fact**', 'Statement, proof, intuition and sources'], ['**Reviews**', 'Verdicts of humans and AI'], ['**Lean**', 'Formal proofs'], ['**Links**', 'What it uses, and what uses it'], ['**Trace**', 'Where it comes from, and who is credited']),
      p('A proof often names other facts the way its paper does, such as **Lemma 2.4** or **Theorem 3**. When the database holds that result, the name is a **link**: point at it, or reach it with the Tab key, to see the fact, and click it to open it. A name is linked only when exactly one fact of that kind has that number, among the facts the proof depends on and then among those found in the same paper, so a name that could mean two facts stays plain text. A fact cited with `@fact:` works the same way.'),
    ],
    related: ['fact-labels', 'reviews', 'traceability', 'consolidation'],
  },
  {
    slug: 'fact-labels', category: 'facts', title: 'Labels and kinds of facts', summary: 'Counterexample, conclusion, dead end and the other labels.',
    keywords: 'labels kinds counterexample conclusion example proof attempt plan dead end direction obstacle guidance verification elaboration lemma theorem definition',
    blocks: [
      p('Each fact has a mathematical **kind** (definition, lemma, theorem…) and one or more **labels**, taken from the vocabulary of Danus, an earlier prover.'),
      list('The buttons above the fact list **filter by kind**: theorems, propositions, lemmas, corollaries, definitions, conjectures and remarks.', 'Danus, an earlier prover, did not state a kind, so its facts show the kind their own text announces.', 'In the **Readable** view, definitions, statements, claims and proofs appear as separate blocks, and a bar at the top jumps to each one.'),
      live((c) => { const e = Object.entries(c.facts.labels); return e.length ? [line('Labels used in this project: ' + e.map(([k, v]) => `**${k.replaceAll('_', ' ')}** (${v})`).join(', ') + '.'), c.facts.counterexamples.length ? line('Counterexamples:', c.facts.counterexamples.map(toFact)) : null].filter(Boolean) : [line('No fact has a label yet in this project.')]; }),
      table(['Label', 'Meaning'],
        ['**conclusion**', 'An established result'], ['**example**', 'A worked example'], ['**counterexample**', 'A case refuting a claim'], ['**proof attempt**', 'A proof not yet accepted'],
        ['**plan**', 'A plan of work'], ['**direction**', 'A line of attack'], ['**obstacle**', 'A difficulty met'], ['**dead end**', 'An approach that failed, recorded to avoid repeating it'],
        ['**master guidance**', 'Guidance for the overall effort'], ['**verification**', 'A check of another result'], ['**elaboration**', 'A more detailed version of a result']),
      p('An extraction labels each fact of a paper or a discussion: **conclusion** for a result, **example**, **counterexample** for a case showing that a statement fails, and **obstacle** for a result showing that a method cannot work (AI client 1.19.0 and later).'),
      tip('Filter the list by label to review, for example, every **dead end** before trying a new approach.'),
    ],
    related: ['facts-overview', 'danus'],
  },
  {
    slug: 'reviews', category: 'facts', title: 'Reviewing and endorsing facts', summary: 'How facts become trusted, and what each status means.',
    keywords: 'review endorse endorsement deny denied validate verdict correct gap incorrect status unchecked disputed checked double trust validate result proof another alternative propose believe true false cited citation accept source check outside reference incomplete',
    blocks: [
      live((c) => c.facts.to_review.length ? [line(`${n(c.facts.to_review_count, 'fact')} await your review. Start with:`, c.facts.to_review.map(toFact)), c.facts.disputed.length ? line('Disputed, and worth a look:', c.facts.disputed.map(toFact)) : null].filter(Boolean) : [line(c.facts.total ? 'You have reviewed every fact of this project.' : 'There is nothing to review yet.')]),
      h('What to verify first'),
      p('The platform ranks the proved facts that no person has checked yet by what rests on them. First come the facts an answer to a question rests on, directly or through other facts, then those a result worth reading rests on, then those many facts rely on. Among equals, the least checked come first. The AI reviews follow this order, and so does the overview\'s **What needs you**.'),
      list('In the list of facts, sort by **To verify first**. Under **Filters**, **To verify** keeps only these facts. **AI review due** keeps those an AI will review next, so there is no need to check them by hand first. **Waiting for a person** keeps those that only a person can settle now.', 'A target icon marks a fact an answer rests on, an eye one that a result worth reading rests on, and a stack with a number one that many facts rely on. Point at the icon for the reason and for what it waits for.', 'A check is **independent** when it comes from a person, or from an AI of another company than the one whose model wrote the proof. Two Claude models, or two GPT models, share their blind spots. The AI-checked icon is gray when only an AI of the same company checked the proof. The automatic review then gives the proof to another company\'s AI when a client of one is around.', 'A member whose AI client is signed in to both Claude and ChatGPT runs everything on one of them, and reviews proofs with the other. Their reviews are independent of everything the first one wrote. This needs client 1.21.0.'),
      h('Endorse'),
      p('**Endorse** is one click in the bar of a fact, which stays at the top of the page while you read. It means that you checked this revision and consider it correct. Click again to withdraw.'),
      p('The bar also holds the parts of the fact (the fact itself, its reviews, Lean proofs, links and trace) and three menus, each item saying what it does: the cross to disagree (**Result, not proof** or **Deny**), **AI** to ask an AI client for a review, a Lean proof, an answer or new facts built on it, and the dots for **Cite**, **Mark as unread**, **Retract** and **Delete**. Above the bar, one line says where the fact stands, as icons with their words: point at each for what it means. A warning there, such as **Rests on unchecked facts**, opens its trace; pointed at, it names the fact that causes it, and says **further down** when that fact is not a direct dependency.'),
      h('Cited results and proved facts'),
      p('A fact is either a **cited result** or a **proved fact**. A cited result states a result of another work without its proof, for example a theorem a paper cites from an earlier one, or a result a paper states with only a sketch ("formalize the proof of Theorem 3.1"): the sketch is kept as its intuition. A proved fact has its proof here.'),
      list('A cited result can only be accepted by a person who read its source: click **Accept**. An AI reads the source of each new cited result **automatically**, once, and says whether the source states it. This is upkeep, done by a [sweep](help:ai-work) once the project has been quiet for a while: results found in the same source are checked together, ten at a time, with the source itself when the project has it: the file, or the PDF attached to the reference. **The source could not be read** means that the AI had neither that text nor what the work states on the web; it says nothing about the result. Papers often cite a variant of what a work states, or what its proof gives: before answering that the result is not in the work, the AI looks for the closest result it states and tries to prove the cited one from it. When it can (**Proved from what the source states**), that closest result becomes a cited result of its own, checked against the work by another AI, and the short proof becomes a proof of the cited one, reviewed like any proof. A check made without the source is made once more when its file or PDF arrives. A paper often quotes a result of another work: when the AI could not read that work, or did not find the result, the [Bibliography](app:bib) page lists it under **PDFs the AI checks need**. Choose the entry of the work it comes from (the names of its authors suggest one), then click **Upload PDF**: the next AI client checks it again with that work, once. The check is also never made by the model that wrote the fact. Its answer is shown apart, as **Source confirmed by AI**, and never accepts the citation: the [native prover](help:native-prover) may use any cited result unless people dispute it or a check finds that its source states something else. Nobody needs to accept every citation: when a result worth reading relies on some nobody accepted, the overview lists them beside it. **Check the source** asks for another check.', 'A proof relies only on facts of the database, cited results included. A review checks it against them: an AI reviewer assumes its dependencies and does not search the web.', 'When a proof still uses a result of another work directly, the fact shows **Outside result**, and what relies on it is marked as incomplete. Under **Results used from other works**, link each one to the fact that states it: search for it in the field beside the reference (cited results come first), then click **Link**. Or mark it **Not used** when the proof only mentions the work. A consolidation proposes these links and writes the cited results that are missing.', 'Proposing a proof of a cited result makes it a proved fact.'),
      p('When a proof uses a result of another work that the project does not have yet, the consolidation proposes to write it as a cited result and link the proof to it. When several proofs cite the same result from the same reference, they share one cited result: a proposal whose statement and reference match a cited result already in the project links to it instead of writing it again, and undoing that proposal leaves it in place.'),
      p('The **Trace** tab lists the cited results a fact rests on, at any depth, and how many a member accepted. Filter the list by **Proved here**, **Cited results** or **Using an outside result**.'),
      h('Accept the result, not the proof'),
      p('**Result, not proof**, in the cross menu of the bar, means that you believe the result, but its proof has a gap or an error. Say which, and point to the step. The fact becomes **Proof disputed**: facts that use it stay usable and are marked as relying on an unproved result, and it cannot support a ratified answer until a proof is accepted.'),
      h('Deny'),
      p('**Deny**, in the same menu, means that the result itself is false, and asks you to point to the error or give a counterexample. The fact becomes **Disputed**, and facts relying on it are flagged. Only human endorsement lets a fact support a [ratified answer](help:answers).'),
      h('When the statement itself is wrong: a correction'),
      p('A repair never changes a statement. When the statement is wrong, for example over ZF where the paper says ZFC, or without a hypothesis the source has, open the **AI** menu of the fact and click **Correct the statement**. Say what is wrong and what it should be, pointing to the source if you can. A corrected statement is another claim: it never edits the fact, it **supersedes** it.'),
      steps('An AI reads your request, the statement, its proof, its source (the PDF, when the project has it) and the facts that use it. It proposes up to three corrected statements, each with a proof: the one the source states, and variants that also hold, such as the old base system with the extra hypothesis its proof needs. Or it answers that the statement is right as it is.', 'An AI of another company checks each proposal against your request, the source and its proof: **Accepted**, **Gap in its proof** or **Rejected**. When none is accepted, another round starts, up to three; then it is left to people.', 'When facts rely on this one, its correction says how many wait for it, and needs nobody: once both AIs accept statements, all of them replace the fact at once, the member who asked is told, and **Undo** brings the fact back. Otherwise you, or any member, tick one or several accepted statements under **Correction of the statement**, and click **Replace this fact by these statements**. Each becomes a new fact, with its proof, definitions and dependencies; the one its source states keeps its sources. The old fact is retracted, marked **Superseded by** them, and kept for the record.', 'Each fact that relied on the old one is read again: an AI checks whether its proof works with a corrected statement, and an AI of another company checks that answer. If it does, the fact relies on the corrected one, its text unchanged, and its reviews start again. If it needed the old statement, a review records the gap and a repair of its proof starts. Their pages say so under **After a correction**.'),
      list('**Undo**, beside **Correction of the statement**, retracts the new facts and brings the old one back. The facts that had been moved to a new one rely on the old one again, as a new revision that needs a new endorsement. Nothing is deleted.', 'While a step is due, the fact says which AI it waits for, or that it waits for a member; the overview lists the decisions waiting.', 'AI clients run corrections from version 1.22.3, or earlier once their member turns on **Correct statements**, **Check corrections**, **Check facts after a correction** and **Check those readings** on the Work page.'),
      h('Instructions to the AI: write @AI in a comment'),
      p('A comment that contains `@AI` is an instruction about what it is on: *@AI add a variant over $\\mathsf{RCA}$* on a fact, *@AI split this into sub-questions* on a question, *@AI you missed Lemma 4.2* on a file. An AI reads it with that object and what surrounds it, and replies in the thread: what it understood, and a line for each thing it started, or why it could not start it. It never edits anything itself: each request goes through the checked path it would take from the page. The line under each comment box says what `@AI` can do there.'),
      table(['On', 'You can ask for', 'What changes, and when'],
        ['**A fact**', '**A variant** (another base system, an extra hypothesis, a special case)', 'The AI writes each variant with a proof and an AI of another company checks it. Nothing changes until a member clicks **Add as variants** under **Variant of the statement**: each becomes a new fact, marked **A variant of** this one. This fact stays, and what relies on it is not touched. **Undo** retracts the variants'],
        ['', '**A correction** of a wrong statement, **a repair** of the proof', 'As for **Correct the statement** and **Repair the proof**, with your comment as the request or the objection'],
        ['', '**A review**, **a Lean proof**, **a source check**, **the project notation**', 'The same task as from the **AI** menu'],
        ['', '**A LaTeX document** of the proof', 'Only from the **AI** menu of the fact: see [A proof as a LaTeX document](help:latex-document)'],
        ['**A question**', '**A strategy**, **sub-questions**', 'Added at once, marked as written by the AI: a strategy as an idea. Delete what you do not want'],
        ['', '**A search** for new facts or for references, **a check of the answers**', 'Queued as from the AI page: the facts found are unchecked, references are confirmed or suggested; each fact an answer rests on is reviewed, or its source checked'],
        ['**A strategy**', '**A search** for new facts that develop it, or for references', 'As above'],
        ['**A file**, **a reference**', '**A new extraction**, following what you say; for a reference, **related works**', 'New facts with their quotations, as any extraction'],
        ['**A notation entry**', '**A change** of the entry', 'A new entry is proposed beside it; members agree on it or reject it. Agreeing on it needs this one changed or rejected first'],
        ['', '**A rewrite** of the facts, **settling** the notation', 'The upkeep passes, started now'],
        ['**A conversation**', '**An extraction** of its facts', 'Only when every member can read it, as in a whole-project conversation: a private conversation\'s participants confirm the sharing on its page']),
      list('Work an instruction queues counts as one of your AI requests.', 'An instruction the AI does not understand, or that asks for something outside these lists (editing an object directly, changing other objects), starts nothing: the reply says what it understood and what you could write instead. A plain question is answered in the thread.', 'Only a person\'s comment is an instruction: a comment written by an AI never starts one.', 'AI clients follow instructions from version 1.22.4, or earlier once their member turns on **Follow @AI instructions** on the Work page. An older client answers the comment as a question, as before, and starts nothing.'),
      h('When an AI finds a flaw: the repair'),
      p('When an AI review finds a gap or an error, the proof is not left there. An AI of **another company** than the reviewer answers the review, with the fact\'s definitions and the facts it may rely on, and, for a fact taken from a paper, **the paper itself**, whose claims, definitions and hypotheses often fill the gap the extraction left: it **repairs** the proof, or explains why **the review is wrong**, or says the gap **cannot be fixed**. A repaired proof is added as another proof, marked **Repair**: the reviewed text never changes, and the statement is never weakened. An AI of the **reviewer\'s side** then checks the repair, or reads the answer.'),
      table(['Outcome', 'What it means'], ['**Both AIs agree on a proof**', 'The reviewer\'s side accepts the repaired proof, or the answer. The review no longer counts against the fact, which is AI-checked: a person still checks it before an answer can rest on it'], ['**Both AIs see a gap neither can fix**', 'Perhaps the statement is what is wrong: an AI then proposes up to three **natural corrections** it can prove (the missing hypothesis, a weaker conclusion, a narrower range), another company\'s AI checks them, and a member chooses one or several, as for **Correct the statement**. A proposal that states the fact as it is, even reworded, is no correction: once the checker says so, its proof is added to the fact as another proof and the statement stays. When the checker did not say so, **Same statement: add as a proof** on that proposal does it. Nothing changes before'], ['**Both AIs agree the statement is false**', 'The repairer showed a counterexample and the reviewer\'s side checked it. The counterexample becomes a **fact of its own**, labelled counterexample, AI-checked, linked from the refuted fact, which gets a review saying its statement is false. An AI then proposes natural corrections of the refuted statement, checked as above, and a member chooses; or people retract it'], ['**No agreement**', 'After three rounds, left to people with both sides\' arguments']),
      list('**Repair of the proof**, under the proof, shows where it stands and each step, with its reasons under **Why**. While a step is due, the fact says which AI it waits for: no need to repair it by hand meanwhile.', 'Once a repaired proof, or any other proof, is accepted, it is the one the fact shows under **Proof**, with who wrote it and who checked it. The disputed first proof, its review and the repair fold under **How this proof was obtained**; the reviews on the **Reviews** tab are those of the first proof.', 'Natural corrections that started while no AI could fix the proof are not lost when the proof is fixed after all, but they no longer replace the fact: a member may add the chosen ones **beside** it, as variants, under **Variants proposed while the proof was disputed**.', 'A person\'s review starts nothing by itself. To have AIs answer it, open the **AI** menu of the fact and click **Repair the proof**.', 'AI clients run the repairs from version 1.22.0, or earlier once their member turns on **Repair proofs** and **Check repairs** on the Work page.', 'To spend your subscription on a few facts only, run `python3 oq.py run --once --fact 12719` in a terminal, with the facts\' numbers (repeat `--fact` for several; client 1.27.16). It repairs, corrects and checks these facts, then stops. All other work keeps waiting. The two AIs must both be connected on this computer, or the check waits for another member\'s client.', 'When an AI says it could not read the paper, as if it were missing, that is a fault of the platform, not of the proof: the AI reports it apart, for the administrators, and the repair gets another round once it is fixed.'),
      p('A proof search may also prove a refused result again, as a **new fact**. The refused one then says **Repaired in**, with the new fact and its status, and the new one says **Repairs**. The link settles nothing: the refused fact and what rests on it stay as they are. Check the new fact, then retract the old one if it is no longer needed.'),
      h('Propose another proof'),
      steps('Open the fact, under **Other proofs**.', 'Click **Propose another proof**, write it with `$…$` for formulas, and save.', 'Other members mark it **Correct**, **Gap** or **Error**. Nobody checks their own proof, and an AI model never checks a proof it wrote.'),
      list('One accepted proof is enough: the fact counts as checked even if another proof is disputed.', 'A reviewer who says the result is false still disputes the fact, whatever proof is accepted.', 'Rewriting a proof clears its reviews. Its author or a project owner can withdraw it.', 'AI clients can propose proofs too, labelled with their model. Cite one as `@proof:`.'),
      h('Write a review'),
      steps('Open the **Reviews** tab.', 'Judge **the proof**: **Correct**, **Gap** or **Incorrect**.', 'If it is not correct, say whether **the result itself** is true, false, or you are not sure.', 'Explain what you checked. An explanation is required for a gap or an error.', 'Click **Submit review**.'),
      h('Status'),
      p('A fact opens in a **Readable** view, with headings, lists, numbered formulas, and formulas typeset in LaTeX. Each formula is read back and compared with the stored text, and one that does not match exactly stays as written. **Original** shows the stored text, which never changes.'),
      table(['Status', 'Meaning'], ['**Unchecked**', 'No independent check yet'], ['**AI-checked**', 'Accepted by an AI model other than its author. A gray icon means only an AI of its author\'s company accepted it'], ['**Human-checked**', 'Accepted by a human'], ['**Human + AI checked**', 'Accepted by both'], ['**Citation accepted**', 'A cited result that a member accepted after reading its source'], ['**Source confirmed by AI**', 'A cited result whose source an AI read: evidence, not an acceptance'], ['**Conjecture**', 'An open statement, not a result: not checked like one, and no proof search builds on it or on what rests on it (shown as **Rests on a conjecture**). A proof search may try to prove it'], ['**Proof disputed**', 'The result is accepted, but every proof has a reported gap or error'], ['**Disputed**', 'A reviewer says the result is false, or found a flaw and nobody accepts the result'], ['**Retracted**', 'Withdrawn by a member']),
      p('In the list of facts, each card shows its title and statement, then small icons: its status (a clock while unchecked, a check once checked, a cross when disputed), where its proof comes from (a person, a sparkle for an AI, both), a book for a cited result, and a robot for the AI that wrote it. Point at an icon for what it means, and at the robot for the exact model. The label **conclusion**, which almost every fact has, is not shown; rarer labels, such as **counterexample**, are. A fact\'s key serves to cite it: **Cite** on the fact\'s page copies it, and typing @ in any text of the platform links a fact.'),
      warn('A new revision needs **new reviews**: endorsements of older revisions no longer count. An AI model cannot validate its own work.'),
      p('A warning also appears on a fact that relies on an unchecked, unproved, disputed or retracted fact, on a citation nobody accepted, or on a proof that still uses an outside result directly, even if the fact itself is accepted.'),
    ],
    related: ['retract', 'traceability', 'lean'],
  },
  {
    slug: 'traceability', category: 'facts', title: 'Traceability: who proved what', summary: 'Human or AI proof, sources, credit and lineage.',
    keywords: 'trace traceability origin human proof ai proof credit author source quote lineage provenance',
    blocks: [
      p('The **Trace** tab of a fact shows where it comes from.'),
      live((c) => [c.facts.human_proofs.length ? line('Facts with a human proof:', c.facts.human_proofs.map(toFact)) : line('No fact of this project has a human proof yet.'), c.facts.ai_proofs.length ? line('Facts with an AI proof:', c.facts.ai_proofs.map(toFact)) : null].filter(Boolean)),
      h('Proof origin'),
      table(['Mark', 'Meaning'], ['**Human proof**', 'The proof is in a human source'], ['**AI proof**', 'The proof was written by AI, even if the statement is human'], ['**Human + AI proof**', 'From both kinds of source'], ['**No proof**', 'No proof is recorded']),
      h('How credit is established'),
      list('**Author of a message or comment:** known by the platform.', '**Authors in the bibliography:** from the reference.', '**Named by the AI client:** marked as unconfirmed.', '**Uploader of a file:** shown as uploader, who may not be the author.'),
      p('**Built on** lists every fact in the dependency chain, so you can see which human proofs an AI result relies on. **Rests on** lists the cited results among them: what a reader must accept from other works for the fact to hold.'),
      warn('The AI client states which part of a PDF contains the statement or proof, and the platform cannot verify this. Compare a fact with its cited page before endorsing it.'),
    ],
    related: ['reviews', 'ai-labels'],
  },
  {
    slug: 'notation', category: 'facts', title: 'Project notation', summary: 'One meaning per symbol, and facts rewritten in it.',
    keywords: 'English translation translate Chinese original language notation symbol definition definitions glossary convention clash meaning FS NS finite sums rewrite rephrase same symbol different meaning variant agree',
    blocks: [
      p('Papers often write the same symbol for different things. For Hindman\'s theorem, some write $\\mathrm{FS}(X)$ for the non-empty finite sums of $X$, and others include $0$ and write $\\mathrm{NS}(X)$ for the sums without it. The project agrees on **one meaning per symbol**, and facts are shown in that notation.'),
      live(() => [line('Open the notation of this project.', [{ label: 'Open the notation', to: { view: 'facts', query: { mode: 'notation' } } }])]),
      h('Agree on the notation'),
      steps('In [Facts](app:facts), click **Notation**.', 'Click **Ask AI to review the notation**: an AI client looks at the notation every fact defines for itself and at the sources, and proposes global entries, one meaning per symbol. You can also propose an entry yourself, under **Propose an entry**; its **Definition fact** is searched by key, title or statement, definitions first, as in [Choosing a fact](help:facts-overview).', 'For each proposal, click **Agree**, **Local**, **Edit** or **Reject**. **What each choice changes** under an entry says what each button changes and what it leaves as it is, and pointing at a button says it too. A symbol has one agreed meaning at a time.'),
      p('Most of this needs nobody: the [consolidation](help:consolidation) adopts the notation itself, when the project lets it apply changes, and the facts are rewritten in it. People look over its choices, confirm or reopen them, and undo any one.'),
      p('The symbols listed under **Defined in several facts** are settled by an AI too: once the project is quiet, a sweep takes thirty of them at a time, and makes each one global, keeps it local to its paper, or records it as another spelling of an entry. It settles the entries still proposed the same way, and rejects those the agreed symbols already express. When the facts word a symbol in several ways, the sweep sorts the wordings into groups of equivalent ones, each in its own color, and settles each meaning that matters on its own: one can become project notation while another stays local to its paper. **8 wordings, all equivalent** means they define the same thing, while **2 different meanings** shows which wordings agree and which differ, with the project entry each meaning is. Wordings added since are shown apart as **Not compared yet**. A symbol that waits for a member offers three choices: **Same as this entry**, when it is another spelling of an entry (the entries naming the same term, such as full-match (HT) and full-match (FUT), are listed first); **Keep local**, when it is a notion of one paper, such as a forcing notion; and **Propose as global**. A settled symbol links to its entry, where it can be reopened or its automatic decision undone. Each symbol of the list says where it stands: compared and settled **now**, in the **next** sweep (the thirty most used), in a **later** one, or **left to the members** when two sweeps read it without settling it; then propose it yourself, or discuss it. It also says what the parameters of each agreed or local entry stand for, when nobody did. An expression in agreed symbols, such as $\\mathrm{FIN}\\cup\\{\\emptyset\\}$ once $\\mathrm{FIN}$ is agreed, needs no entry: it is marked **from project symbols**, and facts are rewritten with it. **Reject** sets an entry aside: it is not project notation, facts keep their own definition, and the AI does not propose it again. A glossary that defines two symbols at once, such as $\\lambda(n), \\mu(n)$, counts as two symbols. Click a figure at the top of the page to go to its section.'),
      h('What an entry applies to'),
      p('An entry applies to the objects its symbol is written with, its **parameters**, and to nothing else. $Y \\leq X$, for infinite block sequences $X$ and $Y$, gives a meaning to $\\leq$ between block sequences only: $\\leq$ between numbers, or for another order, keeps its own meaning, and rewrites leave it as the fact writes it. Each parameter has its color in the symbol: point at it to see its type. **Applies to** under the meaning lists them. A type nobody gave yet reads **type not stated yet**: an AI fills it in when it reviews the notation, or click **Edit** and write one line per type, such as `X, Y: infinite block sequences`. A letter written under or over a relation, the $c$ of $\\le_c$ or the $W$ of $\\le_W$, names the relation and is never a parameter. Another letter that is part of a name gets the type `not a parameter`: it then leaves the parameters, and an AI that wrote such a type, for instance "fixed subscript, not a variable", is read the same way.'),
      p('Uses in a fact are marked between objects written with the same letters, indexed or primed as a proof writes them ($Y_1 \\leq X_0$, $X\' \\leq X$), never between other letters, such as $n \\leq m$. Pointing at a mark shows the meaning, and the types.'),
      list('Click **Local** on a proposal that is too specific to be a project symbol, such as $B \\cup C$ written for a union with $\\max B < \\min C$. Rewrites then unfold it, or define it within the fact. The AI only proposes notations that several facts or sources use.', 'A term that depends on its setting gets one entry per setting, with the setting in parentheses in its name: **full-match (HT)** for Hindman\'s theorem, **full-match (FUT)** for the finite union theorem, **homogeneous (pairs)**. Each is agreed on its own. A fact that stays in one setting may write the bare term, and its notation says which entry it stands for.', 'A notion such as an IP set or a full-match makes sense in any semigroup. Its entry gives the general definition, and lists under **Other forms** how papers define it or write it, for example in $(\\mathbb{N}, +)$ or $(\\mathrm{FIN}, \\cup)$. Facts in one setting keep using it. **Other meanings** are real clashes, which rewrites remove. Each entry shows its symbol, who decided it and the buttons on one line, its meaning below, then labelled rows: **Applies to**, **How sources differ**, **Other forms**, **Other meanings** and **Defined in**, its definition first.', 'Click **Discuss** on an entry to comment on it beside the list. Every member sees the discussion, and an AI proposing or rewriting the notation reads it. Write `@AI` there to ask its opinion.', 'An entry gives the symbol in LaTeX, its meaning, how sources differ, and the other meanings found, with where they appear.', 'Editing the symbol, the meaning or the types of an agreed entry makes it a proposal again.', 'Cite an entry with `@notation:`.'),
      h('Each fact\'s own notation'),
      p('A fact reads alone. It uses the project symbols, and defines every other symbol itself, under **Notation in this fact**. Extraction, proof searches and rewrites fill this in. A local abbreviation stays there rather than becoming a project symbol.'),
      p('In the statement and the proofs, each use of a symbol the fact defines, or of an agreed project symbol, is **underlined with dots**. Point at it, tap it, or reach it with the Tab key to see its meaning, and whether it is the fact\'s own or the project\'s. A symbol the fact defines for itself takes precedence over a project symbol of the same name, and so does a **local** entry of its paper: in Kreuzer\'s facts, $(\\mu)$ is Feferman\'s functional, even though the project\'s $\\mu(n)$ is a binary exponent. A field may keep its standard symbol this way, as long as the fact or its paper defines it. Proposals are not marked until the project agrees on them.'),
      p('The Notation page lists the symbols **defined in several facts**, with each wording of their definition. Wordings often differ while the notion is the same, as for the infinite pigeonhole principle stated for all numbers of colors or for every finite coloring: the page does not judge this itself. The consolidation compares them, adopts the notion once, and records as **other meanings in sources** only the ones that really differ, which the page then shows. One notion written in several ways, such as FS(X), FS(Y) and $\\mathrm{FS}(S)$, is listed once, with its spellings. Single-letter variables of one proof, such as $x_n$, are left out. Click **Propose as global** to make one a project symbol, or let the AI review do it. Once agreed, rewrites use the global symbol instead of the local definitions.'),
      h('Definitions'),
      p('A definition is a convention, not a result. Definitions are no longer listed among the facts, have no review status, and never flag the facts that use them as unchecked. They appear on the Notation page, under **Definitions from the facts**: click **Make an entry** to give one its agreed symbol. New extractions no longer create definition facts, and propose no project notation: a definition found in a paper goes into the notation of each fact that uses it. Project symbols are decided afterwards, by a review of the whole project. When an AI proposes a symbol the project already has, even written another way, such as FS(X) and $\\mathrm{FS}(H)$, it is recorded on that entry, as a clash when its meaning differs.'),
      h('Rewrite the facts'),
      p('**Project** shows the English title, statement, proof, intuition and local definitions when a rewrite is available. **As written** shows the original language. A fact can be queued for translation even without a project symbol. If the automatic pass misses one, request a rewrite from its **AI** menu.'),
      steps('Facts are rewritten automatically, by a [sweep](help:ai-work), once the project has been quiet for a while. Click **Rewrite N facts** on the Notation page to start now, or, in the **AI** menu of one fact, **Write it in the project notation**.', 'An AI client writes the facts again in the agreed notation, a dozen at a time, using what each source means by each symbol. It reads the entries those facts use in full, and the rest of the notation in short; nothing else of the project.', 'The fact shows this version, with **Project** and **As written** above the statement to switch. Beside them, a label says whether a second AI found the same meaning: point at it for what each symbol meant in its source, and for **Same meaning** and **Not the same**.'),
      list('The reviewed text never changes, so endorsements and reviews stay valid.', 'A second AI compares each rewrite with its original, in a sweep, and says whether it states exactly the same. One it finds not the same is hidden, the original is shown with what changed, and the fact is rewritten once more, avoiding that change.', 'Click **Same meaning** or **Not the same** to give your own verdict, before or after the AI\'s: yours replaces it, and no AI changes it.', 'When the agreed notation changes, facts show that their rewrite is out of date, and can be rewritten again.', 'New extractions already write statements and proofs in the agreed notation. Only their quotations keep the paper\'s own notation.'),
    ],
    related: ['facts-overview', 'reviews', 'ai-work'],
  },
  {
    slug: 'consolidation', category: 'facts', title: 'Consolidate the facts', summary: 'Duplicates across sources, missing dependencies, open questions in remarks, subject tags and the project notation.',
    keywords: 'consolidate consolidation notation normalize symbol adopt duplicate same result merge unmerge undo automatic confident confidence history dependency cross paper source link remark open question kind topic topics tag tags subject filter',
    blocks: [
      p('Extraction reads one source at a time, so it cannot see that two papers state the same theorem, or that a proof in one paper relies on a result from another. After the last waiting extraction of a project, an AI client reads the **whole facts database** and proposes changes.'),
      p('A large database, mostly written by AI, cannot all be checked by people. So the AI rates its **confidence** in each change. What it is **confident** about is **applied at once**: merges of facts that state the same result, dependencies, kinds, subject tags and cited results. **Notation** and subject tags change no result, so they are applied when it finds them **probable** too. The rest is read again by a **second AI**, which checks each proposal against the facts: it applies those it agrees with, drops the others, and leaves to people only what needs their judgment, with its reason. What remains waits for people, with **Confident**, **Probable** or **Unsure** beside it.'),
      list('Each applied change is listed under **Applied automatically**, and in the history of its facts, under **Revisions and changes** in the **Trace** tab.', 'Any change can be undone. **Unmerge** brings back a merged fact with its sources, dependencies, proof, stars, tags and question links, and the facts that relied on it rely on it again. The AI never proposes again what people undid.', 'Any member undoes what the AI applied on its own. A merge or an open question that a person accepted, an owner undoes.', 'What the second reading dropped is under **Decided**, with its reason: click **Bring back** to decide it yourself.', 'A fact is marked **worth reading** only when the second reading is sure of it: one it is unsure of is dropped, not left to people.', 'A merge of a fact that replaced another by a decided correction, or of a variant a member asked for, is never applied by an AI, even by the second reading: it waits for people, saying why.', 'An owner can turn automatic changes off, under **Ask for a consolidation**: everything then waits for people, the second reading stops, and suggested references are no longer added on their own.'),
      live(() => [line('See what the AI proposed for this project.', [{ label: 'Open Consolidate', to: { view: 'facts', query: { mode: 'consolidate' } } }])]),
      table(['Proposal', 'What accepting does', 'Who decides'],
        ['**Same result**', 'Keeps the first fact. The other leaves the list: its sources, stars, question links and proposed answers move to the kept fact, its proof becomes [another proof](help:reviews) of it, and the facts that relied on it rely on the kept fact. Its old link opens the kept fact.', 'An owner'],
        ['**Variant**', 'Links two facts of which one is a special case or a weaker form of the other: each fact\'s page names the other. Both stay as they are, and no AI merges them. Undo removes the link.', 'Any member'],
        ['**Missing dependency**', 'Records that a proof relies on another fact. The text does not change, so reviews stay valid. A dependency that would make a cycle is refused.', 'Any member'],
        ['**Open question**', 'A remark that asks something open becomes an [open question](help:open-questions), linked to its source, and leaves the facts. A remark that other facts rely on stays.', 'An owner'],
        ['**Kind**', 'Corrects the kind of a fact, for example a remark that states and proves a lemma.', 'Any member'],
        ['**Subject tags**', 'Adds free tags to the fact.', 'Any member'],
        ['**Notation**', 'Adopts a symbol as the [project notation](help:notation), keeps it local to the facts, or sets a proposed entry aside. The facts are then rewritten in the notation, beside their unchanged, reviewed text.', 'Any member'],
        ['**Worth reading**', 'Marks a fact as real progress: it appears in every member\'s reading suggestions on the [overview](help:question), until each one opens it.', 'Any member'],
        ['**Answers to questions**', 'Proposes an answer to an open question, resting on the fact that settles it, with the AI\'s reason and every caveat that remains. It appears under the question as a proposed answer, labelled with its model: a member [ratifies](help:answers) or rejects it there. Undo withdraws it.', 'A member, by ratifying']),
      steps('In [Facts](app:facts), click **Consolidate**.', 'Read each proposal, the two facts it concerns and the reason the AI gives. Click a fact to open it.', 'Click **Accept** or **Reject**, or **Accept all** and **Reject all** for a whole group. Point at **What Accept and Reject do**, above the proposals, for what each changes and how to undo it.'),
      list('The AI never proposes again what people rejected or undid.', 'Click **Ask AI to consolidate** to run it at any time, for example after adding facts by hand.', 'Each proposal shows the model that made it and its computing time.'),
      h('Notation'),
      p('The consolidation also settles the [project notation](help:notation), so that people need not decide each symbol. When sources disagree, it chooses the most common convention, and gives another symbol to a meaning that also matters. A wrong choice is cheap: undoing it brings the notation back as it was, and the rewrites made in that notation are shown again.'),
      list('An entry it adopted shows **Adopted by the consolidation** on the Notation page. Click **Confirm** to make it the team\'s decision.', 'What a person decided, agreeing, keeping local, rejecting or accepting its proposal, the consolidation never changes.', 'After a change, the facts are rewritten in the new notation by the next sweep.'),
      h('Subject tags'),
      p('Tags are free words for the subject of a fact: an area, a method, an object. They are not a fixed list, so they fit any field. The AI reuses the tags already in the project, so that a subject keeps one name.'),
      list('On a fact, click **Add tags** or **Edit** beside the tag icon, and type the tags separated by commas. A fact has at most 8 tags.', 'Filter the list or the graph by subject under **Filters**. Click a tag to see every fact that has it.', 'The Consolidate page lists every tag in use, with its number of facts.'),
    ],
    related: ['facts-overview', 'notation', 'ai-work', 'reviews'],
  },
  {
    slug: 'lean', category: 'facts', title: 'Lean proofs', summary: 'Attach formal proofs and report whether they compile.',
    keywords: 'lean formal proof compile sorry axiom mathlib verification check hypothesis assume dependencies relative',
    blocks: [
      live((c) => (c.facts.lean.length ? [line('Facts with a Lean proof:', c.facts.lean.map(toFact))] : [line('No fact of this project has a Lean proof yet.')])),
      p('AI clients and agents attach Lean proofs to facts. They appear in the **Lean** tab.'),
      h('Report a check'),
      steps('Compile the code on your computer.', 'Click **Report check** on the proof.', 'Choose **Compiles** or **Fails**, and give the Lean version.'),
      warn('**The platform does not run Lean.** "Compiling" means that someone reported it. Also check that the Lean statement says the same thing as the informal one.'),
      p('Code containing `sorry`, `admit` or `axiom` is detected, and cannot be reported as compiling.'),
      h('Proofs that assume their dependencies'),
      p('Formalizing a whole chain at once is rarely possible. So, as the informal proof does, a Lean proof may take some of the fact\'s **dependencies** as hypotheses of its theorem, named `h_<id>`, and check only this fact\'s own step.'),
      table(['Shown as', 'Means'], ['**Lean: reported compiling**', 'A whole Lean proof compiles, assuming nothing'], ['**Lean: compiles, assuming dependencies**', 'It compiles with some dependencies taken as hypotheses. The card lists them, each with its own Lean state'], ['**waits for Lean**', 'That assumed dependency has no Lean proof yet: a Lean request on it is the next step']),
      list('The AI client accepts a hypothesis only for a real dependency, and only as a hypothesis of the main theorem.', 'A second model compares each hypothesis with the statement of its fact. A hypothesis that says **more** than its fact, for example one that is false, could prove anything, so the proof is refused.', 'When a dependency already has a Lean proof, a new Lean task sees its code and can reuse its definitions.'),
      warn('Even when every assumed dependency has its own Lean proof, the two files were not compiled together: read that the hypothesis and the dependency\'s Lean theorem say the same thing.'),
    ],
    related: ['reviews', 'ai-client'],
  },
  {
    slug: 'latex-document', category: 'facts', title: 'A proof as a LaTeX document', summary: 'Turn a checked result and everything it relies on into a LaTeX article with its PDF.',
    keywords: 'latex tex pdf document article export paper write up proof chain dependencies bibliography cite compile',
    blocks: [
      p('In the **AI** menu of a fact, **LaTeX document** assembles the fact and **every fact its proof relies on** into one LaTeX article, each proved before it is used. It is added to [Files](app:files) as an **AI-generated file**, with its `.tex` source, its `.bib` and the PDF.'),
      table(['Part', 'What it contains'],
        ['**Notation and definitions**', 'What each fact defines for itself, and the project notation it uses. A symbol two facts define differently lists both, each with its fact'],
        ['**Results from other works**', 'Results cited without proof, with their sources from the bibliography or the files: they are **cited, not proved**'],
        ['**Proofs**', 'Each proved fact as a lemma or theorem with its proof, followed by how it was checked and a link to it. When a review found a flaw in a fact\'s own proof and another proof of it was accepted, that other proof is the one printed, with its own check. A fact named in a proof, by its number or by its name in a paper, becomes a reference'],
        ['**References**', 'The references and files the facts cite']),
      h('When it is available'),
      list('The fact has a proof, and it is **checked**, by a member or an independent AI review.', 'Every fact it relies on is checked too, and every cited result is not disputed. Otherwise the menu item says which fact is not checked yet.'),
      h('Who writes it'),
      p('**Nobody rewrites the mathematics.** The platform assembles the facts\' own statements and proofs. An AI client whose computer has LaTeX compiles it, without network access, and the platform accepts the PDF only of the source it built. Asked again after the facts change, it becomes a **new version** of the same file.'),
      warn('The text is the facts\' as the project records them, written by AI models. Read it before you send it anywhere.'),
    ],
    related: ['files', 'reviews', 'ai-work'],
  },
  {
    slug: 'retract', category: 'facts', title: 'Retracting or deleting a fact', summary: 'What to do when a result turns out to be wrong.',
    keywords: 'retract retraction reinstate delete wrong error false broken dependents chain',
    blocks: [
      live((c) => [c.facts.retracted.length ? line('Retracted in this project:', c.facts.retracted.map(toFact)) : line('No fact is retracted in this project.'), c.facts.broken_count ? line(`${n(c.facts.broken_count, 'fact')} rely on a disputed or retracted fact:`, c.facts.broken.map(toFact)) : null].filter(Boolean)),
      h('Retract'),
      steps('Open the fact, click the dots at the end of its bar, then **Retract**.', 'Give the reason.', 'Everything that depends on it is flagged, and its authors are notified.'),
      p('The fact stays visible, marked as retracted. Any human member can retract a fact or **Reinstate** it.'),
      h('Delete'),
      p('The person who added a fact, or an owner, can delete it if **nothing depends on it**. Otherwise, retract it.'),
    ],
    related: ['reviews', 'traceability'],
  },

  // ---------------------------------------------------------------- Working with AI
  {
    slug: 'ai-client', category: 'ai', title: 'Personal API keys', summary: 'What your AI client can read and write.',
    keywords: 'api key personal token ai client claude code connect extract facts instructions',
    blocks: [
      tip('To set up an AI client, follow the [step-by-step guide](help:ai-setup). This page explains what a key allows, and how to use it with your own tools.'),
      p('A **personal API key** lets your own AI client read what you can read, and submit facts, reviews, Lean proofs, open questions, proof strategies and proposed answers.'),
      live((c) => [line(c.me.keys ? `You have ${n(c.me.keys, 'active key')}.` : 'You have no API key yet.', [{ label: 'Open your keys', to: { path: '#/profile' } }]), line(`Project id to give your client: \`${c.project.id}\`.`)]),
      h('Set it up'),
      steps('Open [your profile](app:profile), under **Personal API keys**.', 'Name the key and click **Create key**.', '**Copy it now:** it is shown only once.', 'In the **AI client app**, open **Accounts** and paste the key. With the command line or another AI client, open **Command line or another AI client** in the same window instead.'),
      h('What your client can do'),
      table(['Can', 'Cannot'], ['Read everything you can read', 'Write messages or comments in your name'], ['Submit and revise its facts, process AI tasks', 'Change files, or add to the bibliography without validation'], ['Add questions, revise strategies and propose answers', 'Ratify an answer, or declare a question solved or a strategy successful'], ['Submit reviews and Lean proofs', 'Manage members or retract facts']),
      h('Ask it to'),
      list('**Extract** results from a paper or a discussion, with the page and an exact quote.', '**Deduce** new results, with a proof.', '**Review** a fact with a different model.'),
      warn('Treat a key like a password. Revoke it on your profile if it may have leaked. Before citing a private conversation, your client must ask you, because every project member sees facts.'),
    ],
    related: ['ai-labels', 'danus', 'project-agents'],
  },
  {
    slug: 'ai-work', category: 'ai', title: 'How AI works in this platform', summary: 'The queue, what AI clients do, and what stays in human hands.',
    keywords: 'ai work queue task request client decentralized extract facts opinion @ai ask references suggestions derive computation',
    blocks: [
      p('The platform **stores and displays** the research. It never runs an AI model. Each member can run an **AI client on their own computer**, with their own Claude or ChatGPT account. When a client is running, it takes the waiting work, one task at a time or several at once, as its owner chose. The platform never shows the name of the computer a client runs on: a client appears as **Computer** with its AI tool, numbered when a member runs several.'),
      live((c) => [line('See what is waiting in this project.', [{ label: 'Open AI work', to: { view: 'ai' } }])]),
      shot('ai-page.webp', 'The AI work page with a status banner, figures, the queue and the new request form', 'The AI work page.'),
      h('What the AI does'),
      table(['Work', 'How it starts', 'What you get'],
        ['**Consolidate the facts**', 'Automatically after the last waiting extraction, or on the Consolidate page', '[Proposals](help:consolidation) to merge duplicates, add dependencies, turn remarks into questions, tag subjects and settle the notation'],
        ['**Agree on notation**', 'A request on the Notation page, or on one fact', 'Proposed notation entries that a person agrees on, or a fact rewritten in the agreed notation'],
        ['**Extract facts**', 'Automatically for an uploaded file or new version. On request for a reference or a [conversation](help:conversations)', 'Facts with an exact quotation, and the base system and hypotheses as the source states them: ZFC stays ZFC, not ZF, and a result stated without one gets none. A quotation not found in the source is refused'],
        ['**Answer a question**', 'Write `@AI` in a message or a comment', 'A reply in the same thread, labelled with its model'],
        ['**Follow @AI instructions**', 'Write `@AI` in a comment', 'A reply in the thread, and what it asks among the actions possible on what the comment is on: a variant of a fact, a strategy for a question, a new extraction of a file, a change of a notation entry. Each through its own checks: another company\'s AI, and a member for any new result'],
        ['**Find references**', 'A request on the AI work page or the bibliography', 'References confirmed by their DOI or arXiv record, added at once; suggestions that a person accepts for the others'],
        ['**Check the sources**', 'A sweep, once the project is quiet, on the strong model: up to 10 new cited results of one source at a time. On request for one', 'Whether each source states the result, with the same hypotheses and base system. Evidence only: a person accepts the citation'],
        ['**Rewrite in the project notation**', 'A sweep, once the project is quiet, or **Rewrite N facts** on the Notation page', 'Facts written again in the agreed notation, a dozen at a time, beside their unchanged text'],
        ['**Check rewrites**', 'A sweep, after the rewrites', 'Whether each rewrite states exactly what the original states. One that does not is hidden'],
        ['**Settle the notation**', 'A sweep, once the project is quiet', 'The symbols several facts define, made global, kept local or attached to an entry, thirty at a time'],
        ['**Second reading**', 'A sweep, after a consolidation', 'The proposals the consolidation was not sure of, applied or dropped, and the rest left to people'],
        ['**Correct statements**, **Check corrections**', 'When a member asks, from the AI menu of a fact', 'An AI proposes corrected statements with proofs, checking the source; one of another company checks each. A member chooses which replace the fact as new facts; the old one is superseded'],
        ['**Check facts after a correction**, **Check those readings**', 'When a fact is superseded', 'Each fact that relied on it is read again: relinked to a corrected statement, or a repair of its proof starts'],
        ['**Repair proofs**, **Check repairs**', 'As soon as an AI review finds a flaw, round after round, on clients with them turned on (by default from 1.22.0)', 'An AI of another company repairs the proof or answers the review; one of the reviewer\'s side checks it. Up to three rounds; then people decide'],
        ['**Review proofs**', 'A sweep, once the project is quiet, on clients that turned it on', 'An independent AI review of each proof nobody checked, which also compares the statement with the quotation of its source (a base system or a hypothesis changed is reported), six at a time, in the order of **What to verify first**: what an answer to a question rests on first. Never by the model that wrote the proof, and another company\'s AI first: a client signed in to both Claude and ChatGPT reviews with the one that did not write the proof. A proof only its author\'s company checked goes to the other company\'s AI when one is around. A proof one model could not check goes to another, then to people. Two models give two reviews. A fact taken from a paper is reviewed **with the paper**: what the paper defines or proves before counts as justified, and the review names it. A fact an AI found flawed without its paper is reviewed again with it, once: that review counts, and the earlier one stays shown as **replaced by a review with the paper**'],
        ['**Prove new facts**', 'A member manually starts a [proof search](help:danus) from their client', 'New facts, marked unchecked. It reads every fact with its proof, and, toward a question, the answers already proposed: when one almost settles it, it works on closing the gap']),
      p('These actions are also available where they are useful: on a reference, a file, a conversation, a fact or a question. They all join the same queue.'),
      p('In the **New request** form of the AI work page, a review, a source check or a Lean proof works on one fact: search for it under **Fact** by key, title or words of its statement, as in [Choosing a fact](help:facts-overview).'),
      h('Your AI requests'),
      p('Each member may make **40 AI requests in any 24 hours**, so that nobody uses up the AI subscriptions of the team by accident. **Your AI requests**, in the request form of the AI work page, shows how many you made, as a bar that turns amber near the limit and red at it, and when the oldest one frees up: each request counts for 24 hours. Pointing at an AI button anywhere shows the same count. At the limit the buttons are greyed out until a request frees up. Only what you ask for counts: the upkeep the platform queues on its own, sweeps and the extraction of uploaded files, counts for nobody.'),
      h('In what order'),
      p('AI clients do first what someone is waiting for, and heavy background work last: a question to `@AI`, then reviews, source checks and reference searches, then consolidation and notation, rewrites in the project notation, and the extraction of files last. Your own request goes before the same work queued automatically. Some tasks wait for others: a consolidation waits for the extractions that are adding facts, and rewrites in the project notation wait for the consolidation that may change it.'),
      h('Upkeep: sweeps'),
      p('Work that nobody waits for is not one task per fact. Checking the sources of cited results, rewriting facts in the project notation, checking those rewrites, reading uncertain proposals again, reviewing proofs and consolidating are done by **sweeps**: one task for each kind, queued once the project has been quiet for 30 minutes (no new facts, no extraction running), at most every hour, or every day for the consolidation when something changed. A sweep takes what is left when an AI client starts it, a batch at a time, and the next one carries on at once while work is left, so a change of notation is caught up within the hour. So a large extraction makes one sweep, not one task per fact.'),
      p('AI clients run the checks of rewrites and the second reading from version 1.20.0. An older client runs them only once its user turns them on, on the **Work** page of the client. **Review proofs** is new: each member turns it on there, since it uses a strong model for every proof nobody reviewed.'),
      p('So the queue shows one line per kind of work, with a bar of how many are done, running and waiting, and **after other work** when everything of that kind waits for something else. Click a line to see its tasks, in the order they will run. The activity on the overview groups the same way: an extraction that adds 40 facts makes one line.'),
      p('If an AI answer lacks the check that confirms it read the task data, the client can try again with the task data in the prompt. Large papers stay in the task folder. The client discards any answer that still lacks the correct check.'),
      h('AI clients and computing time'),
      p('The **AI clients** panel of the AI work page lists the clients running now: working, on hold, or online and waiting for work. The clients that have worked on this project but are not running are folded under **Not running**, most recently seen first; click it to see them. The figures above count all of them.'),
      list('A green dot means the client is online and waiting for work. A blue dot means it is working, with the task and how long it has run. A client that works counts as online for as long as its task or its proof search round runs, also on the team\'s pages (**AI on**).', 'An orange dot and **On hold** mean the client waits for a usage limit of its AI (or the hours its owner chose): it is not stuck, and resumes on its own. Point at **On hold** to see when. **Partly on hold**, for example **Claude on hold, ChatGPT keeps doing the reviews and checks**, means that one of its two AIs waits while the other works: the model shown beside its name is then the one of the other AI\'s last task. When the hold comes from a limit its owner set in the client (daily caps, working hours, the share of the subscription it may use, a monthly cap, a run\'s own stop), the same place says where its owner can change it; a limit of the AI subscription itself only resets. A proof search waiting for its limit shows the same.', 'When the platform does not answer for a moment, the client waits and tries again: a finished task\'s result is sent again (the platform records it once), and a proof search asks for its next round again a minute later instead of stopping. A task that fails on the computer goes back to the queue at once, with what went wrong.', 'Each client shows its owner, model and version. **Update available** means a newer client exists.', 'The figures show the computing time of this project over 7 days, 30 days or all time, split between **standard tasks** (extraction, questions, references, reviews and Lean) and **proving new facts** (proof searches), with the number of new facts they produced. They also show each client and each kind of work.', 'Time is measured by each client. It counts finished tasks and tasks that failed for good, when the client measured them. Proof searches report their time even when they stop without a result, from client 1.9.1.', 'On the overview, **AI on** marks the members whose client is running, and **AI computing** gives the total time of the project. The list of projects shows it for each project.'),
      h('Choose the models'),
      p('Each member chooses the model for each kind of work in their client, on the **Work** page, because the work uses their own subscription. **Automatic** uses Opus for every kind of work, @AI questions included (client 1.26.51). **Project notation** proposes entries with Opus and rewrites facts with Sonnet, since a rewrite renames symbols and a stronger model checks each one. Those names follow new Claude releases. With ChatGPT, Automatic uses the model set in Codex, except for rewrites, which use the newest Luna model the account offers. A model you choose for **Project notation** is used for both. The model that really ran is recorded on each result.'),
      p('Beside the model, choose its **effort**: how long it reasons. More is slower and uses more of your plan. With Claude, Automatic is high for repairs of proofs, corrected statements and Lean proofs, and medium for the rest. With ChatGPT, it is the one set in Codex.'),
      p('Claude Code can move one run from Opus 5.6 to Opus 5.5 when its safety check flags the request, which happens on some mathematics. That concerns this run alone: **Recent work** on **Home** and the log say so, and the next run uses Opus 5.6 again. In a proof search, the facts and notes of that round then name both models, as **claude-opus-5-6 or claude-opus-5-5**, because Claude Code does not say which one wrote what: a check by either is not an independent one.'),
      h('Avoid repeating work'),
      p('A client does not repeat an extraction of the same PDF or file version if a model **at least as strong** already finished it. Opus 5.6 covers Sonnet 5.6, and Sonnet 5.6 covers Haiku 5.5. Models that cannot be compared, such as Claude and GPT, or Opus 4 and Sonnet 5, may each run it. An **Extract again** request then waits for a suitable model.'),
      h('Comments and fact extraction'),
      list('Extraction reads the **comments** on a file or a reference, including the passage and page they point to.', 'A comment never becomes the result: statements, proofs and quotations come only from the text.', 'A comment about a result appears among the sources of its fact, marked as **supporting**, **disputing** or **clarifying** it. This does not change the status of the fact.', 'When people add, edit, resolve or remove a comment, the reference shows **new comments**, and extraction can run again.'),
      h('Check a fact'),
      list('**Independent review**, in the **AI** menu of a fact, asks a model independent of the author to referee the proof. It cannot be the same model or one known to be weaker. A client with both Claude and ChatGPT can review the work of either. The referee reads the statements of the fact\'s dependencies, and the proof of a dependency whose construction the fact uses. A published result the proof quotes without a cited fact for it yet is checked as quoted, not counted as a gap: the platform turns it into a cited result that people check against its source (from client 1.26.16). The automatic **Review proofs** reads the same way. From the command line (client 1.27.5), `oq.py review ask --fact 12` asks for the same review, and `oq.py review record` puts a check made elsewhere on the fact, with its report and its model. A check by the model that wrote the fact is shown as such and does not count as independent.', '**Lean proof**, in the same menu, asks a client with Lean installed to formalize the fact. The proof is recorded only if Lean compiles it with no `sorry` and only the standard axioms, and a different AI model judges that the Lean statement matches the fact. If Lean proves the **negation**, the fact receives an incorrect review instead.'),
      warn('A compiled Lean proof proves **the Lean statement**. The comparison with the fact is an AI judgment, so a person should still confirm it. An AI review is useful evidence, not a proof.'),
      h('Ask the AI in a discussion'),
      steps('In a conversation, write your question and click **Ask AI**. With an empty draft, it asks for the AI’s opinion on the discussion.', 'Anywhere else, type `@` in a message or a comment, then choose **Ask AI** or keep typing `@AI`.', 'The next AI client of someone who can read the discussion answers in the same thread, and you are notified.'),
      p('In a conversation, a line above the reply box shows whether the AI is waiting for a client, working, or could not answer. The AI reads up to the 100 latest messages before your question, and its answer is labelled with its model.'),
      p('It also reads the beginning of each fact\'s statement. Cite a fact in your question with `@fact:` and it reads that fact\'s whole statement and proof, up to 10 facts.'),
      h('Validate suggested references'),
      p('A suggestion must give a DOI, an arXiv id or an address. When its DOI record at Crossref, or its arXiv record, has the same title and first author, the reference is real: it is added to the [bibliography](help:bibliography) at once, and listed under **Added automatically**, where **Take back** removes it again if nobody used it. Only the identifier is sent to Crossref or arXiv.'),
      p('The others wait for you. **Open the link to check it**, because an AI can invent a reference. **Accept** adds it to the bibliography with its AI origin. **Reject** removes it from the list.'),
      shot('ai-suggestions.webp', 'Suggested references with their reason, source link, and Accept and Reject buttons', 'Suggested references wait for a person.'),
      h('Privacy'),
      list('A task from a **private conversation** goes only to the AI clients of its participants.', 'A client sends the content of its tasks to **the AI provider of the member who runs it**. Each file uploaded to the project can therefore be read by the provider of any member running a client.', 'To limit what your client handles, use for example `--only ask,bib`.'),
      warn('Do not upload a document to a project if it must not reach the AI services used by its members.'),
      h('Safety'),
      p('The AI runs in a read-only mode and does not receive your key. It returns a structured answer, which the client checks and submits. AI content stays labelled, and only people [endorse facts](help:reviews) and [ratify answers](help:answers).'),
    ],
    related: ['ai-setup', 'ai-client', 'danus'],
  },
  {
    slug: 'ai-setup', category: 'ai', title: 'Install an AI client', summary: 'Choose your guide: Claude or ChatGPT. No experience needed.',
    keywords: 'install setup tutorial step by step beginner terminal claude chatgpt codex openai anthropic client commands',
    blocks: [
      tip('Start from the [AI client page](app:client). It detects your system and shows the easiest way to install.'),
      p('You need **about 15 minutes** and one AI subscription. You do not need to know how to program: each step gives a command to copy.'),
      p('Home shows local settings while the app checks sign-in, project queues and subscription usage. These checks finish automatically. A usage check in progress does not mean you have reached a limit.'),
      h('Choose your guide'),
      table(['If you use', 'Follow'], ['**Claude**', '[Install with Claude](help:ai-setup-claude)'], ['**ChatGPT**', '[Install with ChatGPT](help:ai-setup-chatgpt)']),
      p('You control how much of your subscription it uses: see [the app and usage limits](help:ai-app).'),
      h('What is a terminal?'),
      p('A terminal is a window where you type commands. Copy a command from the guide with its **Copy** button, paste it in the terminal, and press **Enter**.'),
      list('**Mac:** press ⌘ Space, type `Terminal`, press Enter.', '**Windows:** open the Start menu, type `PowerShell`, press Enter.', '**Linux:** open the Terminal application.'),
      tip('Your computer must stay on, with the client running, for it to work. Any member can run one: the team needs only one at a time.'),
    ],
    related: ['ai-setup-claude', 'ai-setup-chatgpt', 'ai-work'],
  },
  {
    slug: 'ai-app', category: 'ai', title: 'The AI client app and your usage limits', summary: 'Start, stop and limit what the client uses of your subscription.',
    keywords: 'windows exe smartscreen protected linux appimage fuse libfuse2 ubuntu debian fedora projects active paused pause resume contribute contribution switch backup backups automatic weekly retention keep copies update updates upgrade engine automatic updates permissions new version latest app desktop graphic interface limit limits usage quota subscription budget percent pause hours tokens stop command line billing cost price pay api key credits extra',
    blocks: [
      p('The AI client has a **graphic interface** and a **command line**. Both use the same engine and the same limits.'),
      h('Install the Mac app'),
      steps('Open the [AI client page](app:client). When the Mac app is published, a **Download** button appears there. Until then, the page gives one command that opens the same interface.', 'Open it and drag **Open Questions AI** to **Applications**.', 'Open the app. If macOS blocks it, open **System Settings**, then **Privacy & Security**, and click **Open Anyway**. This appears because the app is not yet signed with an Apple developer certificate.', 'From version 1.22.1, the app clears the download mark of its own engine when it starts. With version 1.22.0, the window may never open: open **Terminal** and run `xattr -dr com.apple.quarantine "/Applications/Open Questions AI.app"`, which removes the mark from this app only, then open it again. If the engine still does not start, the app now says so, with this command.', 'On the **Accounts** page, install or sign in to your AI, then paste your [personal key](help:ai-client).', 'On **Home**, click **Start**. Closing the window keeps it working from the menu bar. Choose **Quit** there to stop it.'),
      h('Install the Windows app'),
      steps('On the [AI client page](app:client), download **open-questions-ai-windows.exe**, for 64-bit Windows 10 or 11 on Intel or AMD computers.', 'Open it. The app installs for your account, without administrator rights, and adds a shortcut.', 'If Windows shows **Windows protected your PC**, click **More info**, then **Run anyway**. This appears because the app is not signed with a paid certificate.'),
      h('Install the Linux app'),
      steps('On the [AI client page](app:client), download **open-questions-ai-linux.AppImage**. It runs on most distributions from 2020 on, on Intel and AMD computers (x86-64).', 'Make it executable: right-click it, **Properties**, **Allow executing as a program**, or run `chmod +x open-questions-ai-linux.AppImage`.', 'Double-click it, or run `./open-questions-ai-linux.AppImage`.'),
      list('If it does not start and mentions FUSE, install `libfuse2` (Ubuntu 22.04 and later: `sudo apt install libfuse2`), or start it with `./open-questions-ai-linux.AppImage --appimage-extract-and-run`.', 'On ARM computers, use the one-command version below.'),
      p('The installable app includes everything it needs. The one-command version needs Python 3.8 or later, on Mac, Windows or Linux.'),
      shot('app-home.webp', 'The Home page of the client, with its status, usage meters, projects and activity', 'Home: is it working, and how much has it used?'),
      p('Use the sidebar to switch sections. On narrow screens the six sections appear across the top. **Prove** opens **Prove new facts**. You can also find updates under **Accounts**.'),
      h('Choose your active projects'),
      p('The **Home** page says first what the app is doing: **Working**, with the task each agent has under way, its project and how long it has run; **On hold**, with the reason and when it resumes, and, when the reason is one of your own limits, a button to the page where you change it (**Change the limit**, or **Change the cap** for the API key); a limit of your AI subscription itself has none, since it only resets; or **Not running**. Below it, today\'s tasks, computing time and tokens against your caps, your projects, and **Recent work**: each task finished since the app opened, **Done**, **Failed** or **Handed back** to the queue, with its result. The full log is folded at the bottom. On the other pages, one line at the top says the same in short. Before the app is set up, Home shows the three steps to get started instead.'),
      p('**Agents working at the same time**, on Home, is how many tasks this computer does at once: one by default, eight at most (client 1.27.0). It is one number for every kind of work: notation, rewrites, reviews, extractions and the rest. Each agent takes the next waiting task. More agents empty the queue sooner and use your subscription faster; your caps count the tasks of all of them, those under way included: near a daily cap of time or tokens, fewer agents may work, and Home says so. When an update is ready, the agents finish their task and take no new one until it is installed. The change applies at once: new agents start now, and those too many finish the task they are in. [Proof searches](help:danus) are not counted: each has its own agents. From the command line: `python3 oq.py limits --agents 3`, which also reaches an open app within a few minutes, or `python3 oq.py run --agents 3` for one run, which keeps its number until it ends.'),
      p('Each project has an **Active** or **Paused** switch. Your computer only takes work from active projects, and a new project starts active.'),
      list('A task already running finishes. A proof search on a paused project ends, or waits if you chose to continue after a reset.', 'Pausing affects only this computer. The requests stay in the queue, and other members\' clients can process them.', 'Your usage limits are the same for all projects and are shared between the active ones.'),
      p('From the command line: `python3 oq.py projects` shows the list, `python3 oq.py projects pause 12` pauses a project, and `python3 oq.py projects resume 12` makes it active again.'),
      h('Choose the work and the models'),
      p('The **Work** page lists every kind of work, grouped by purpose. Use the switch beside each task to allow it on this computer. Choose a model for each AI task. LaTeX compilation runs locally without a model. **Automatic** shows the model it uses today, and follows new releases. The menu below each model sets its effort. Changes are saved together, with **Save** at the bottom.'),
      p('A setting that differs from its default has a colored bar and a line such as **Changed · default: Opus 5.6**, on **Work**, on **Limits** and in the form of a new proof search. **Reset to defaults** appears at the top as soon as one differs. It fills in the default values: on Work and Limits nothing changes until you press **Save**, and **Discard** keeps your settings. On Work it covers the switches and the models of the AI shown; on Limits, the caps and the working hours, not billing or your projects. A setting you leave at its default follows the default of each new version of the client; one you changed stays as you set it (client 1.26.51).'),
      p('[Versions of the AI client](app:client-versions) lists the new features and the bugs fixed in each version. The **Updates** panel of the app links to it.'),
      shot('app-work.webp', 'The Work page, with switches and model choices for AI tasks', 'Work: what this computer does, and with which model.'),
      list('With both Claude and ChatGPT signed in, **Models for** switches between the models of each. Work runs on the AI in use; the other one reviews independently what the first wrote.', 'Each Claude model is offered as its newest version, named with the version it runs today, such as **Fable, newest (now 5.2)**: it moves to each new release on its own. A fixed version, typed under **Other model…**, stays behind when a newer one comes out, and the menu then shows it as **an older version**. Every fact records the exact version that wrote it (client 1.26.20).', '**Opus 5.6 and Sonnet 5.6** need Claude Code 2.1.354 or later (client 1.26.49). With an older one, the menus show the versions it still runs, and **Accounts** offers **Update Claude Code**: it runs Claude Code\'s own updater, keeps your sign-in and choices, and the next task uses the new models.', 'The ChatGPT menus work the same way (client 1.26.49): **Sol**, **Astra**, **Terra** and **Luna** each run the newest version your account offers, and **Automatic** runs the newest version of the model set in Codex. ChatGPT versions chosen in these menus before now follow their family.', '**Other model…** at the bottom of a menu takes an exact model name.', 'Lean proofs need Lean: **Install Lean** is under Checking.'),
      h('Keep your subscription for yourself'),
      p('Before each task, the client checks your limits. If one is reached, it waits and resumes later. Your AI account is not used while it waits.'),
      shot('app-limits.webp', 'The Limits page, with levels, the share of the subscription, daily limits and working hours', 'Limits.'),
      p('Choose a **level**, or set your own values under **Custom**. Working hours are set with **From** and **Until**, overnight included.'),
      table(['Limit', 'Light', 'Balanced (default)', 'Generous', 'Works with'],
        ['Share of the session limit', '30%', '50%', '80%', 'ChatGPT'], ['Share of the weekly limit', '30%', '50%', '80%', 'ChatGPT'],
        ['Tasks per day', '10', '20', 'No cap', 'Both'], ['Computing minutes per day', '60', '120', '480', 'Both'],
        ['Longest task', '20 min', '30 min', '60 min', 'Both'], ['Tokens per day (Advanced)', '1,000,000', '2,000,000', 'No cap', 'Both']),
      warn('**ChatGPT** reports the real share of your subscription. **Claude** does not report it to unattended tools, so the client applies its daily caps and stops when Claude says a limit is reached. These caps count only what this client used, not your other use of Claude.'),
      p('With both Claude and ChatGPT signed in, **each has its own limit**. When one reaches it, **Home** shows that AI on hold until its reset, and the other one keeps working: as the main AI, as the independent checker of the other one\'s work, and for proof searches.'),
      p('An AI\'s **sign-in can expire**. The client then puts that AI on hold, gives its background task back to the queue, and pauses a proof search, even one set to stop at a usage limit. **Home**, the search and **Accounts** show a **Sign in** button: once you have signed in, the work continues by itself within about a minute, and nothing found is lost. Before a long proof search, **Sign in again** on the **Accounts** page renews the sign-in early (client 1.26.47).'),
      p('Claude can also reach the limit of **one model** only, such as its weekly Fable limit. Then only that model waits until the date Claude gives: the work set to it waits, a proof search on it waits, or stops if you chose so, and Claude\'s other models keep doing everything else (client 1.26.21).'),
      p('A task already running can go slightly past a limit, because limits are checked between tasks. A [proof search](help:danus) runs only when you start it, with its own stops, checked every 30 seconds: the daily caps and the **Longest task** do not apply to it. A task never runs past its **Longest task** time: the client then stops the AI with every process it started (on Windows, `codex` starts several), so none keeps working, and spending, in the background. Update a client older than 1.26.4: it stopped only the first of them.'),
      h('New kinds of work from the platform'),
      p('Much of the AI work is only reasoning: answering @AI, reviewing the notation, consolidating the facts. The platform defines these **procedures** itself, with their instructions and the form of their answer, so a new one reaches your client **without an update**. The client runs it with the model you choose, and sends the answer back. The platform checks the answer and records it.'),
      list('A new procedure is **off** until you turn it on, under **Added by the platform** on the **Work** page, or run `python3 oq.py procedures --on ID`. The ones your client already knew of when it was released, such as checking the source of a cited result, are on until you turn them off. Turn on **Turn on new kinds of work automatically** to accept them in advance.', 'Choose its model on the same row, or with `python3 oq.py models --set ID=opus`. By default a demanding procedure uses a strong model, and a simple one a fast model.', 'A procedure gets only the task\'s data. The model has no shell and no access to your files. Web search is allowed only when the procedure needs it, and its description says so.', 'The client checks that the AI read the task\'s data: its answer must repeat a value written in it. On Windows the task\'s files are in the folder `.open-questions` of your home, which the sandbox of Codex lets it read. An AI that still cannot open them gets the data in its prompt, and a task whose AI did not read it fails and is tried again, rather than ending done with nothing.', 'A procedure that needs something your client cannot do yet is shown as **Needs a newer client**, and never runs.', 'Your limits, working hours and paused projects apply to every procedure.'),
      h('Who pays'),
      p('By default the client uses **your subscription only**. It ignores API keys found on your computer, never goes on with a **Claude Console** account saved there when your Claude sign-in expires (client 1.26.48), and stops with an explanation if your AI tool is set to use a paid key. To use a paid API key on purpose, choose it on the **Accounts** page, **for each AI separately**: for example an API key for Claude and your ChatGPT plan for Codex. From the command line: `python3 oq.py limits --billing claude=api` (or `--billing api` for both).'),
      p('For Claude you can also use **API credit you already pay for** (on platform.claude.com). Under **Billing**, Claude\'s choice is two questions, which make four combinations: **Uses first**, your subscription or your API key, and **When it cannot be used**, Claude waits or switches to the other. **Subscription, then wait** is the default: Claude works on your plan and waits at its limits. **Subscription, then switch**: when Claude reaches its plan limit, its work and a proof search go on with the key, and return to the plan at the reset. **API key, then switch**: every call uses the key, and while the key cannot be used (none saved, credit used up, the monthly cap, the API\'s rate limit, a key Anthropic rejected) Claude works on your plan, and returns to the key once it can. **API key, then wait** needs **no Claude subscription** (no Claude sign-in on this computer) and **never uses it**, even if you are signed in: while the key cannot be used, Claude waits, and the Accounts page and the proof search say why. A rejected key stays held until you save another one. A short line under the two questions says what the combination does (from client 1.26.10). Paste the key (it starts with `sk-ant-api`) under the choice and click **Save the key**: the page then says **API key saved**, or, under the field, why the key was refused (an empty field, a key copied in pieces, or a subscription token, which starts with `sk-ant-oat`; before client 1.26.9 that reason was written at the top of the page, out of sight). it stays on this computer, readable by your account alone, and only Claude gets it, never the platform or the agents. A **monthly cap in dollars** (100 by default, 0 for none) stops the key once this computer has spent that much this month, from the cost Claude reports for each call; the page shows what was spent. A proof search\'s long calls count while they run, every minute, from the tokens Claude reports (from client 1.26.8): the cap can stop a search in the middle of a round, and the exact cost replaces the estimate when the call ends. If the API reaches its own rate limit or runs out of credit, the key is set aside until it can be used again, and Claude switches to the plan or waits, as chosen. Running directly on your computer, the agents of a proof search can read the files of your account, the key included. From the command line: `python3 oq.py limits --billing claude=hold --api-cap 100 --claude-api-key set`, where `claude=` takes `subscription`, `hold` (subscription, then key), `api_then` (key, then subscription) or `api` (key only).'),
      warn('The client cannot see whether **usage credits** are on in your Claude account. Keep them off, or set a monthly cap, to be sure nothing is charged past your plan limit.'),
      h('Optional automatic backups'),
      p('Save your schedule and folder changes before using **Back up now**. It uses the last saved settings. The client asks before discarding edits when you leave this section.'),
      p('The **Backups** page of the client can save a dated copy of each of your projects on your computer. **It is off until you turn it on.** It then runs **every week and keeps the last 4 copies** of each project, unless you change this.'),
      steps('Open the client and click **Backups**.', 'Tick **Back up automatically**.', 'Choose the frequency, how many copies to keep and, if you wish, a folder.', 'Click **Save**. To make a first copy at once, click **Back up now**.'),
      list('Each copy is verified before it is kept. Older copies are removed only after that, so a failed backup never costs you an earlier one.', 'Automatic backups run while the client is open. If your computer was off, the client catches up when you open it again.', 'From the command line: `python3 oq.py backup --on` turns them on, `--off` turns them off, `python3 oq.py backup` makes one copy now, and `--list` shows them.'),
      warn('A copy contains what you can see in the project, so keep its folder private. It is a [readable copy](help:download-project) for you. It cannot restore the whole platform, which remains the [administrator\'s backup](help:backups).'),
      h('Keep it up to date'),
      p('The client looks for the latest release on [GitHub](https://github.com/LudovicPatey/projects/releases), and on your platform, when it starts and every few hours. Its menu shows your version, and **Check for updates** checks at once. A release that needs a newer platform is not offered.'),
      list('**Command-line version:** click **Update now**, or run `python3 oq.py update`. The file is verified with a checksum before it replaces the old one, and the client restarts. While `oq.py run` or a proof search works, the client hears of a new version from the site, also looks every half hour, and installs it by itself between two tasks or rounds; `oq.py update --auto off` turns this off.', '**Installed app:** most versions change only the app\'s engine. **Update now** downloads it, checks its checksum and restarts the app in a few seconds, between two tasks: the work that was running resumes. The app itself is not reinstalled, so your computer does not ask again for its permissions. By default the app hears of them from the site at once, also looks every half hour, and installs them by itself, never during a task or a backup; a proof search finishes its rounds in progress, then goes on after the update; turn off **Install updates automatically** under **Accounts** to choose the moment yourself.', '**New app:** when a version needs a newer app (rarely), a **Download** button appears instead. Install it over the old one; on a Mac, it then asks again for its permissions.'),
      p('An update never starts while work is running, and your settings and limits are kept.'),
      warn('When the platform changes in a way that an old client cannot follow, it refuses that client. The client then stops and shows **Update required**. Nothing is lost: the waiting work stays in the queue until an up-to-date client takes it.'),
      h('Debug recording'),
      p('When the client misbehaves on a computer (a task that never ends, an AI that keeps working while the client says it is on hold, an error nobody understands), turn on **Record everything for an audit** under **Accounts**, or run `python3 oq.py debug on`, and let it run again. The client then records each AI process it runs (its prompt, its whole output, its exit code and how long it took, and whether its time limit stopped it), each call to the platform, its log, and each task\'s outcome with the error\'s details. It works the same on Windows, a Mac and Linux. **Home** says while it is on.'),
      list('**What is removed:** your personal key for the platform, a Claude API key or token, secrets of the environment and anything that looks like a key, before anything is written; also e-mail addresses and the ids and names of your AI account and organization (from client 1.26.14; the platform removes them from what older clients send).', '**Where it goes:** the records wait in a file of your computer and are sent to the platform every 30 seconds; if the platform cannot be reached, they are kept and sent later.', '**Who reads it:** the owners of a project, through an [audit key](help:administration), for the tasks of that project and what your computer did between tasks; the tasks of private conversations never. The platform deletes the records after 30 days.', '**Turning it off** stops recording; what is waiting is still sent, and what was sent stays for its 30 days. It uses some disk space and bandwidth, so turn it off once the problem is understood.'),
      h('From the command line'),
      cmd('python3 oq.py update --check', 'Check for a new version'),
      cmd('python3 oq.py app', 'Open the graphic interface'),
      cmd('python3 oq.py debug on', 'Record everything for an audit (off, status, send)'),
      cmd('python3 oq.py limits --max-session-percent 30 --max-weekly-percent 40 --hours 22-7', 'Change the limits'),
      cmd('python3 oq.py models --effort lean=high', 'Change how long the model reasons on a kind of work'),
      cmd('python3 oq.py models --defaults', 'Put the models and efforts back to their defaults'),
      cmd('python3 oq.py limits --defaults', 'Put the limits and hours back to their defaults'),
      cmd('python3 oq.py limits --pause', 'Pause'),
      cmd('python3 oq.py limits --resume', 'Resume'),
      cmd('python3 oq.py review ask --fact 12', 'Ask for an independent review of a fact'),
      cmd('python3 oq.py review show --fact 12 --full', 'Read the reviews of a fact'),
      cmd('python3 oq.py review record --fact 12 --verdict correct --model gpt-6.2-sol --report report.txt', 'Record a check made elsewhere'),
      cmd('python3 oq.py prove notes --campaign 6 --note 5979', 'Read a note of a proof search whole (without --note, list them)'),
      cmd('python3 oq.py fact add --project 1 --file fact.json --checked-by claude-opus-5-6 --report report.txt', 'Add a proof found outside a proof round, with the check another AI made of it'),
      cmd('python3 oq.py procedures', 'List the platform\'s procedures, and whether each one runs here'),
      cmd('python3 oq.py procedures --on consolidate --auto off', 'Turn one on, and keep new ones off'),
    ],
    related: ['ai-setup', 'ai-work', 'danus'],
  },
  {
    slug: 'ai-setup-claude', category: 'ai', title: 'Install with Claude', summary: 'Step-by-step tutorial for Claude Code, with screenshots.',
    keywords: 'claude code anthropic install tutorial step by step setup terminal login oq.py',
    blocks: [
      p('This guide installs **Claude Code**, the command-line version of Claude, then connects it to this platform.'),
      h('Step 1: Check your Claude plan'),
      p('Claude Code needs a paid plan such as Pro, Max, Team or Enterprise, or a Console account. The free plan of claude.ai does not include it.'),
      p('With a plan, the client uses **your plan limits, at no extra cost**. The Anthropic API is a separate paid product, and you do not need it.'),
      warn('Keep **usage credits** off in your Claude settings, or set a monthly cap. If they are on, work past your plan limit can be charged. Anthropic intends plans for ordinary individual use, so keep the limits of the client moderate and check its current terms.'),
      h('Step 2: Install Claude Code'),
      tip('Using the **Open Questions AI app** with **Claude for Mac** already installed? The app finds the Claude Code included in it, so you can skip this step. The commands below still need a separate installation in the Terminal.'),
      p('Open a [terminal](help:ai-setup), copy the command for your system, and press **Enter**:'),
      cmd('curl -fsSL https://claude.ai/install.sh | bash', 'macOS and Linux'),
      cmd('irm https://claude.ai/install.ps1 | iex', 'Windows (PowerShell)'),
      p('**Close the terminal and open a new one**, then check the installation:'),
      cmd('claude --version'),
      h('Step 3: Sign in to Claude'),
      cmd('claude'),
      steps('Your browser opens. Sign in with your Claude account and approve.', 'Back in the terminal, answer the first questions.', 'Type `/exit` and press **Enter**.'),
      p('To read long PDFs, also install **Poppler**: `brew install poppler` on a Mac, or `sudo apt install poppler-utils` on Debian and Ubuntu.'),
      ...clientSteps('claude'),
    ],
    related: ['ai-work', 'ai-setup-chatgpt', 'danus'],
  },
  {
    slug: 'ai-setup-chatgpt', category: 'ai', title: 'Install with ChatGPT', summary: 'Step-by-step tutorial for Codex, with screenshots.',
    keywords: 'chatgpt codex openai gpt install tutorial step by step setup terminal login pdftotext oq.py',
    blocks: [
      p('This guide installs **Codex**, the command-line tool of ChatGPT, then connects it to this platform.'),
      h('Step 1: Check your ChatGPT plan'),
      p('You need a ChatGPT account whose plan includes Codex. Check the current plans on the OpenAI website.'),
      h('Step 2: Install Codex'),
      p('Open a [terminal](help:ai-setup), copy the command for your system, and press **Enter**:'),
      cmd('curl -fsSL https://chatgpt.com/codex/install.sh | sh', 'macOS and Linux'),
      cmd('powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', 'Windows (PowerShell)'),
      p('The desktop app\'s **Install** button, on its Accounts page, runs the same command. If it fails, the reason appears under the button.'),
      p('**Close the terminal and open a new one**, then check the installation:'),
      cmd('codex --version'),
      h('On Windows: let ChatGPT open files'),
      p('ChatGPT opens files by running small commands, and Codex refuses all of them on Windows until its protection is set up. Without it, a task with a large document can fail.'),
      steps('In the app, click **Allow file access** in the message on **Home** or **Prove new facts**. If you chose **Not now**, the button is still under **Accounts**. In a terminal, run `py oq.py file-access allow`.', 'Answer **Yes** when Windows asks for an administrator\'s permission.', 'Wait for the check: the client has Codex open a test file, without using any AI. It can take a few minutes. If something fails, the reason appears under the button.'),
      p('If the reason is **CreateProcessWithLogonW failed: 267**, the client is older than 1.27.18: update it and start it again. No new setup is needed.'),
      p('Codex creates protected Windows accounts, in which its commands run. They can then **read the files of your Windows account**, except folders such as `.ssh` and `.aws` and the client\'s own folder, which holds your platform key, and change none during the client\'s tasks. This does not let the agents open a private link.'),
      p('**To undo it**, close the client and Codex, delete the line `sandbox = "elevated"` from the file `.codex\\config.toml` of your account, then open PowerShell as administrator and run `codex sandbox uninstall`. While that line is there, Codex sets itself up again.'),
      p('The client needs **pdftotext** to read PDFs with Codex:'),
      cmd('brew install poppler', 'macOS (with Homebrew)'),
      cmd('sudo apt install poppler-utils', 'Debian and Ubuntu'),
      p('On Windows, download the command line tools from [xpdfreader.com](https://www.xpdfreader.com/download.html) and add their folder to your PATH.'),
      h('Step 3: Sign in to ChatGPT'),
      cmd('codex'),
      steps('Choose **Sign in with ChatGPT**.', 'Your browser opens. Sign in and approve.', 'Back in the terminal, press **Ctrl+C** twice to leave.'),
      ...clientSteps('codex'),
    ],
    related: ['ai-work', 'ai-setup-claude', 'danus'],
  },
  {
    slug: 'project-agents', category: 'ai', title: 'Project agents', summary: 'AI members that take part in discussions.',
    keywords: 'agent bot ai member token prover automated conversation mention',
    blocks: [
      p('A **project agent** is an AI member of one project. Unlike a personal key, it can join conversations, comment and upload AI files.'),
      live((c) => (c.people.agents.length ? [line('Agents of this project:', c.people.agents.map((a) => ({ label: `${a.title} (${a.model || 'no model'})`, to: { view: 'members', query: { user: a.id } } })))] : [line('This project has no agent yet.' + (isOwner(c) ? ' You can create one under [People](app:members).' : ' An owner can create one.'))])),
      h('Create an agent (owners)'),
      steps('Open [People](app:members), under **AI agents**.', 'Enter a **name** and its **AI model**, which is required.', 'Click **Create agent**, and **copy the token**: it is shown only once.', 'Run your agent with this token. An example built on Claude is in the [repository](https://github.com/LudovicPatey/projects/blob/master/examples/claude_agent.py).'),
      h('Talk to it'),
      p('Add it to a conversation, or [@mention](help:writing) it. It answers only while its program is running.'),
      p('An agent cannot modify human-written files, manage members or retract facts. **New token** revokes the old one at once.'),
    ],
    related: ['ai-client', 'ai-labels'],
  },
  {
    slug: 'ai-labels', category: 'ai', title: 'How AI content is labelled', summary: 'Model, responsible user and generation time.',
    keywords: 'ai label model generation time responsible user provenance transparency badge',
    blocks: [
      p('Everything written by AI displays a violet label such as `claude-opus-5-6 · for Claire · 12.4 s`.'),
      table(['Part', 'Meaning'], ['**Model**', 'The model that produced it. Always required'], ['**for…**', 'The person it worked for: the owner of the key, or the owner who issued the agent’s token'], ['**Time**', 'The generation time, shown only when it was actually measured']),
      p('This information is stored with each item, so it stays correct if an agent later changes model.'),
      warn('An AI label says who produced the content, not that it is correct. See [reviewing facts](help:reviews).'),
    ],
    related: ['traceability', 'ai-client'],
  },
  {
    slug: 'danus', category: 'ai', title: 'Prove new facts', summary: 'Let a team of AI agents search for proofs with the platform\'s own prover.',
    keywords: 'several searches at the same time parallel simultaneous list runs one question platform prover native campaign lead lanes verifier windows no installation default database continue earlier run build on established claims verifier strategies claude engine chatgpt experimental native mac macos directly sandbox prove proof proving search new facts agents danus earlier prover removed run launch start stop button duration time limit session weekly reset resume continue derive',
    blocks: [
      p('**Prove new facts** lets a team of AI agents search for new proofs on your computer, with **the platform\'s own prover**, on a Mac, on Windows and on Linux alike. Its instructions are adapted from [Danus](https://github.com/frenzymath/Danus), an open-source multi-agent system that earlier clients could also install and run: the client no longer includes Danus, in the app or in its command line.'),
      h('How it works'),
      list('**Nothing to install**: no isolated machine and, on Windows, no WSL. The agents are sessions of ChatGPT or Claude on your computer, signed in on the Accounts page.', 'The agents work from the **project\'s own facts and notes**, through tools the client serves: search and read facts, share notes, submit a proof, cite a published result. They have no shell. With Claude they read only their folder; with ChatGPT they run in the Codex read-only sandbox, which writes nothing but **can read the files of your account**. The first run with each AI asks you to accept this.', 'A **lead** plans the work in lanes, and revises its plan as results come; its plan appears under **Proof strategies** on the question or under **Project-wide strategies** on the Questions overview.', 'Each proof is checked by a **separate session** before it is added, by the other AI when both are signed in. Accepted, it becomes a fact of the project at once, with that check as an AI review; people review it like any other.', 'The run and its status are listed on the AI page and on its question or the Questions overview. Several members can work on the same search: their clients share its lanes.'),
      h('Several searches at the same time'),
      p('**Prove new facts** opens on the list of the searches of this computer: those **In progress**, then those that **Ended**, with the question, the state, the time used, the agents and the new facts of each (client 1.27.0). **New proof search** starts one more, while the others go on, up to eight at once.'),
      shot('app-danus-list.webp', 'The list of proof searches: two in progress, each with its question, state, time, agents and new facts and the buttons Open and Stop, then one that ended', 'Several searches at once, each on its own question.'),
      list('**One search, one question**, with one main agent that thinks about that question only. To work on several questions, start a search for each.', '**Open** shows a search: its conversation while it runs, its results once it has ended. What you write to one main agent never reaches another, and a draft stays with its search while you look at others.', '**Stop** ends that search only. Each has its own running time, agents and instructions, chosen when it starts.', 'A question can have **one search at a time** on a computer: a second one would share its main agent and its plan. For more agents on it, choose them when you start the search.', 'All searches, and the background tasks, **share your subscription**: with several, its limit comes sooner. The form of a new search says what is already at work.', '**Remove** takes an ended search off this list only. Its facts, notes and conversation stay on the platform. The list keeps the last 30.', 'A search that was running when you updated from an earlier version goes on, as the first of the list. An update of the client waits until every search has ended.'),
      p('Choose a model and reasoning effort for the **Main agent** and the **Sub-agents** under **Advanced** in the new proof search form. Each model is a list; **Other model…** lets you type an exact name, for that search only: the next one starts from the newest version of the same family. Both are **adaptive** by default: from client 1.27.3, the client looks at the models your account offers and chooses by their measured strength on research mathematics and their cost. The **usual** model is the least costly one that comes close to the best; the **stronger** one is the best. The usual model writes the plans, and after two plans in a row without substantial progress the stronger one writes the next one, once. The usual model also starts each task, and the stronger one takes the tasks the main agent marks as the main obstacle and those a round left unfinished, for at most half of the rounds. With ChatGPT these are Sol and Astra. With Claude, Opus 5.6 is both, so it does everything; if Claude\'s safety check moves a round to an earlier version, Fable takes the hard rounds for six hours. **When a search stalls** (client 1.27.4), after two plans in a row without substantial progress, an **adviser** proposes other approaches before the next plan: the AI that checks the proofs, or a fresh session of the same AI if you have only one. It reads the problem and the routes tried, not the plans. The main agent decides, and the advice appears in the strategy of the question, with the name of its model. If the stronger model reaches its own limit, the usual one goes on alone. Choose a model, the usual one included, to use it for every plan or every round. Both roles use High effort by default. Choices that differ from the defaults are marked, and **Reset to defaults** puts them back in the form. **Independent review** on the Work page sets the verifier model.'),
      h('Talk to the main agent'),
      p('**Open** a search in the list of **Prove new facts**: its conversation shows as soon as the main agent is ready. **All searches** goes back to the list, and stops nothing. Choose **Run details** to check time and usage. **Talk to the main agent** takes you back, even after the search ends.'),
      p('Choose a suggestion to fill in a draft. Edit it before sending. Press **Enter** to send or **Shift+Enter** for a new line. The copy button keeps the original formulas and formatting. The down arrow jumps to the latest message. The client shows the last 24 messages. Open **Mail** for the full conversation.'),
      p('After a proof search starts, ask the main agent a question such as **What is the current strategy?** It answers using the latest saved plan, worker notes and recent rounds. Each reply uses the main agent’s model and effort and counts against your AI allowance. The conversation is private by default and appears in your project’s **Mail**. If a reply fails, **Retry reply** uses the question already saved in Mail. A question does not change the run.'),
      h('Tell the search what to change'),
      p('Choose **Instruct** above the message box to send an instruction instead of a question, such as **Read fact 2768 before planning**. The lead of the search reads it at once, changes its plan and the agents’ lanes, then answers in the conversation what it changed. It can decline an instruction, and then says why. Until it answers, the instruction is marked as waiting, and the agents see it too. Sending an instruction costs nothing by itself; the lead’s work counts against your AI allowance as usual.'),
      p('A search started from the command line has no conversation. From client 1.27.6, instruct it, or any other search of your projects, with `prove instruct`, listed with the other commands below. Read the lead’s answer with `prove instructions`: it is not sent to **Mail**.'),
      h('See the facts a search produced and used'),
      p('On **Run details**, the run\'s card shows its state, its new facts and, while it runs, its time and usage. Choose the number of new facts, or open **Facts**, to see them. **Produced** lists the facts the search found, this run\'s first, then those of earlier runs on the same goal. Beside each: where it stands now (accepted by the verifier, checked by a member, disputed or retracted, or relying on such a fact), the agent and model that found it, the facts it was built on and how many facts use it.'),
      p('**Taken into account** lists the facts the search was given at the start (those your instructions and the current plan name by number, then those closest to the question), found by a search, read in full, or cited in a plan or a proof, with how many rounds did so. Type a fact’s number to check whether the search ever saw it: if not, **Ask the lead to read it** opens the conversation with that instruction ready to send. The list starts with client 1.26.30, at the first round after you update.'),
      p('Both lists come by pages of 25 facts: **Previous** and **Next** below a list move through it, and say which facts are shown out of how many. A new search in **Find a fact** starts again at the first page. The page shown stays while the facts are read again, every minute while **Facts** is open.'),
      p('Choose the **AI of the agents** at the top of the new proof search form. Choose ChatGPT, which reports its usage, or Claude, whose plan does not report how much of it remains, so that a run with Claude needs a time limit. With **Claude**, the agents can search the web, and what they read is sent to Claude.'),
      h('Start a proof search'),
      p('Start proof searches manually in the AI client with **Start proving**, or run the command below. The website displays the runs and strategies.'),
      steps('On **Prove new facts**, choose **New proof search**, then the **project** if you have several.', 'Choose the **question to work on**, in the tree of the project\'s questions, or a waiting request of the team if one is listed. The question is the goal by itself: its sub-questions are not, and each can have a search of its own. A solved or refuted question cannot be chosen, nor one that a search of this computer is working on, but their open sub-questions can. The search writes its plan, **Proof search with the native prover**, on the page of the question.', 'Choose **how long, and with how many agents**: a ready-made choice, or every setting under **Advanced**.', 'Optionally, open **Instructions for the agents**, the line just before **Advanced**: what you write there goes to every agent with its goal, such as a case to try first. Closed, the line says **written** when there are some.', 'Under **Advanced**, if the ready-made choice does not suit: the models, the number of agents, when to **stop** (a running time, a share of your session limit, a share of your weekly limit: the first one reached stops the run), and what happens at a usage limit (**end the run**, or **wait and continue after the reset**).', 'Press **Start proving**. Facts appear in the project as they are found.'),
      p('If another member\'s search is already under way on the question, the new run joins it. Its **Instructions** then go to that search\'s lead as an instruction, as if sent with **Instruct**: the lead applies it at its next look and answers in the conversation.'),
      p('**To give the agents a document**, do not name a file or a link in the instructions: they cannot open it. Upload the document on the project\'s [Files](app:files) page. An AI client then takes its results with their proofs into [Facts](app:facts), where every agent of every search finds them.'),
      p('For ChatGPT, a new form starts at 40% of session usage and 50% of weekly usage, or less if your general limits are lower. The summary shows both sets of limits when they differ. Choose **Use general limits for this run** to copy them into the form, or adjust the percentages under **Advanced**. This leaves your general settings unchanged.'),
      shot('app-danus.webp', 'The proof search form: what is already at work, the AI of the agents, the project, the questions as a tree with one chosen, the ready-made settings, then the Instructions and Advanced lines', 'Set up a run.'),
      p('Under the question, choose how long and with how many agents: **Suggested** is worked out for the goal, with its reason (a question: one agent for six hours, since each agent first spends a round reading the project, often 20 to 30 minutes with Claude; a request: one agent for three hours); **Short try** is one agent for an hour, ending at a usage limit; **Long run** is one agent for eight hours, waiting through usage limits; **Team** is three agents for four hours. From client 1.26.17 the suggestions are longer (three to six hours): new results take several rounds of 20 to 30 minutes each. **Advanced** shows every setting: changing one makes the run **Custom**. The form warns when a run would be mostly reading, or when there are more agents than the goal can share out.'),
      p('When a run that waits through usage limits reaches one, it says **Proof search paused until** the reset, on this page and on **Home**: it continues by itself then, as long as the app stays open and the computer awake. Nothing found so far is lost, and the waiting time does not count in its running time.'),
      p('The proofs are checked by the other company\'s AI when both are signed in on this computer, which makes the check independent. When that AI reaches its limit, or the session and weekly limits of the **Limits** page, the agents\' own AI checks the proofs meanwhile, in a fresh session, and the run says so. With one AI only, it always does. Such a check is not independent: the fact says so, and a review by another company\'s AI is asked for whenever a member\'s client offers one. Before client 1.26.18, a checking AI at its limit made every submission fail.'),
      table(['Stop', 'What it means'], ['Running time', 'Time the agents actually work. Time spent waiting for a reset does not count. With ChatGPT, `0` means no time limit. With **Let each agent finish its round** (on by default), each agent finishes the round it is in when the time is up, for at most 60 more minutes: a round stopped in the middle is lost, and a later run starts again from what the agents saved. The agents are told their time, and to save what they learn as they go.'], ['Session usage', 'With ChatGPT, stops at this percentage of your session limit.'], ['Weekly usage', 'With ChatGPT, stops at this percentage of your weekly limit.']),
      p('Your [general limits](help:ai-app) on session and weekly usage, and your working hours, always apply: a run cannot go above them. The **daily caps** of the **Limits** page (tasks, computing minutes, tokens) and its **longest task** are for the tasks the computer takes from the platform: from client 1.26.17 they do not cut a proof search short, which has its own running time. Usage is checked every 30 seconds, so a run can pass a limit slightly, especially with many agents.'),
      shot('app-danus-run.webp', 'A running proof search with its running time, session and weekly usage against their stops, new facts and a Stop button', 'Follow a run, and stop it at any time. Facts found so far are kept.'),
      warn('With **no time limit** and **continue after the reset**, the search uses your subscription up to your stop level in every period, until you stop it.'),
      p('**Stop** ends every AI of that search at once, and leaves the other searches running: its agents, the main agent and the checks of proofs. What an AI had not saved yet is lost; the facts and notes so far are kept, and a new search on the same goal continues from them. Before client 1.26.44, a stop during the main agent\'s plan took 30 seconds, and the next search could start without a plan of its own.'),
      p('A search also **stops on its own after repeated failures** (client 1.27.10): when three plans of its main agent fail in a row, or three rounds of its agents (two for each agent when there are several). It then shows the last error and, when there is one, the newer version of the client to install. The facts and notes are kept. A usage limit, an expired sign-in or a round you stopped does not count as a failure.'),
      p('**An owner of the project can stop a search on somebody else\'s computer**: on the question, **Stop…** beside the run, with a reason if useful. Members can stop their own runs the same way, from any computer. Only that computer stops; the others go on, and everything found is kept. Its member is notified, sees who stopped it and why, and can start it again. A run started from the app stops within a minute; one started from a terminal with a client before 1.27.10 first finishes its rounds in progress, up to an hour.'),
      p('**Several computers on the same question work together**: they share one plan, their main agents plan in turn (one that plans continuously leaves its place after each session of an hour; when its last two plans brought no real progress, another computer writes the next one at once, first of all one that uses another AI, with its stronger model or an independent opinion), each saying what it keeps of the plan before and what it changes, and each agent receives a different task as long as there are enough. When a plan fails on one computer, another writes it at once.'),
      p('**They check each other\'s proofs**: when a computer has only one AI, that AI checks its own agents\' proofs. Another computer on the same question whose AI comes from another company then checks them again, those most rests on first, and the check appears on each fact. The search does not wait for it. A proof is refused only when a second reading confirms the problem, and only for a defect of substance: a false claim, or a gap that needs a new idea. Points of writing, such as a missing citation, are listed on the fact with their correction, and the fact stays usable (client 1.27.14).'),
      p('**A computer that fails does not hold the others**: one that sleeps or loses its network gives up its task, and the main agent\'s role, after ten minutes. A main agent that thinks the search is finished cannot end it alone while other computers work: another one must agree.'),
      p('**Updates during a search**: the site tells the client at once when it has a new version, and the client also looks every half hour and before each new search. This uses no AI. When updates install themselves, each agent first finishes its round, then the client updates and the search goes on where it was. In a terminal, turn this off with **oq.py update --auto off**.'),
      p('If the client or computer stops, the search halts by itself within a few minutes. A search set to continue picks up when you reopen the app.'),
      cmd('python3 oq.py prove run --project 1 --question 12 --workers 2 --minutes 240', 'The same proof search from the command line. Run it in several terminals, with a question each, for several at once'),
      cmd('python3 oq.py prove stop --campaign ID', 'Stop it from another terminal (without --campaign: every run on this computer)'),
      cmd('python3 oq.py prove instruct --campaign ID --text "Read fact 2768 before planning."', 'Tell the lead of a search what to change (--file FILE for a longer text)'),
      cmd('python3 oq.py prove instructions --campaign ID', 'Read what the lead was told, and what it answered'),
      h('Facts of the earlier prover'),
      p('Facts found by Danus with an earlier client stay in the project, with **danus** as their tool, and are reviewed like any other. Danus does not state a kind, so they show the kind their own text announces.'),
      live((c) => (c.facts.danus.length ? [line('Facts found by Danus in this project:', c.facts.danus.map(toFact))] : [line('This project has no fact found by Danus.')])),
    ],
    related: ['ai-client', 'fact-labels', 'native-prover'],
  },
  {
    slug: 'native-prover', category: 'ai', title: 'The native prover (experimental)', summary: 'A proof search on the project\'s own facts, shared by every member\'s client.',
    keywords: 'native prover campaign round lead worker lane verifier verify cite literature notes dead end comparison danus pharos route board checkpoint audit experimental mcp tools',
    blocks: [
      p('The native prover is the proof search of [Prove new facts](help:danus). It adapts the instructions of [Danus](https://github.com/frenzymath/Danus), an earlier prover, but works directly on the project\'s facts: there is nothing to copy or translate.'),
      table(['', 'What it is'],
        ['**Campaign**', 'A proof search on one question (some earlier ones were on several, or on the whole project). Every member\'s client can join it, within its own limits.'],
        ['**Lead**', 'A round every 30 minutes, or as soon as every lane is finished: one client sums up the state of the search, gives guidance and splits the work into **lanes**. **Where it stands** begins with the one obstacle left, the rounds that moved it and those that only went around it, and since when it has not moved (client 1.26.54). An AI that finishes its lane says so with the outcome, shown under the task as **Finished**, and no other AI is given it again (client 1.26.46). A task marked **Main obstacle** is given out first, and goes to the stronger model of an adaptive search. The lead is adaptive too: after two plans in a row without substantial progress, as it grades the routes itself, the stronger model writes one plan, unless a member chose a fixed model for it (client 1.27.1). The summary updates the strategy on the question or the campaign’s plan in the Questions overview.'],
        ['**Route board**', 'Every approach the lead ever considered, dead ones included: its mechanism, status, the exact statement its next piece must deliver, its obstruction, and a grade of its recent progress. An untried route gets a probe before a standing allocation. A route is **dead** only when a checked fact rules it out or another route took it over. Otherwise it is **parked**, with the AI models that tried it, and a search with other models reviews it and may reopen it (client 1.26.43). Shown in the strategy on the question'],
        ['**Checkpoint**', 'Every 4 hours, or when the picture changes, the lead audits every route and writes a dated record that never changes: the verdict, the key theorems established and expected, what is dangerous. It reads the latest one first when it resumes. The verdict appears in the strategy'],
        ['**Worker**', 'A round: a session of at most 30 minutes on one lane. It starts with what earlier rounds did on this lane and the facts that every lane proved since the lead’s plan, so that it does not prove them again (client 1.26.53). The AI searches the facts and the notes, shares notes, and submits results. Its search reads facts in any language and notation (Chinese, $\\Delta^0_2$ or Δ⁰₂, the third jump however written), finds a fact by its number, lists apart what the best matches build on, and reading a fact shows the facts built on it. Every tool answer tells the minutes left in the round, so that the AI writes down where it stands before the round is cut off. An AI that ends without using the prover’s tools has done nothing that can be kept: the client starts it once more in the same round (client 1.26.42), then records the round as failed and goes on with the next.'],
        ['**Verifier**', 'A fresh session that sees only the statement, the proof and the facts it cites. Accepted, the result becomes a fact, with the verifier\'s review. Rejected, its repair hints are shared as a note.']),
      list('A proof may build only on facts that are established or that the verifier accepted, and on cited results, with everything they rely on. An unchecked proved fact must be verified first.', 'A result of the literature becomes a [cited result](help:reviews), checked against its source at once. Before citing, it is shown the facts of the project that already state something close, and uses them instead when they say the same thing (client 1.26.19). The prover may use any cited result unless people dispute it or its source states something else: people check the citations that matter, not all of them. When a result worth reading relies on cited results nobody accepted, the overview lists them, so that you check those sources.', 'The verifier is the other AI when your computer has both Claude and ChatGPT: its acceptance then counts as an independent check.', 'The sessions have no shell: they read, search the web, and use the prover\'s tools. Your platform key stays in the client.'),
      h('Run it'),
      cmd('python3 oq.py prove run --project ID --question ID --workers 2 --minutes 120', 'Join or start a campaign'),
      cmd('python3 oq.py prove stop --campaign ID', 'Stop this campaign\'s run after its rounds in progress (without --campaign: every run on this computer)'),
      cmd('python3 oq.py prove runs --campaign ID', 'List who works on a search now, on every computer, with a round number for each'),
      cmd('python3 oq.py prove stop --campaign ID --round ID --reason "..."', 'Stop the run of another computer (owners of the project), or your own'),
      h('A periodic or a continuous lead'),
      p('In the app, choose it for each search on **Prove new facts**, under **Advanced**, in **How the main agent plans** (client 1.27.7). It is **periodic** unless you change it there.'),
      table(['', 'Periodic (default)', 'Continuous'],
        ['**How it works**', 'One plan about every 30 minutes. In between, the agent that wrote it proves like the others.', 'One agent only leads, all the time.'],
        ['**Advantages**', 'It uses less of your subscription, and every agent proves. Any member’s client can write the next plan, and each plan is a fresh look at the search.', 'It changes the tasks within minutes of a report, a new fact or your instruction, and it follows each task closely.'],
        ['**Drawbacks**', 'A finished task or a new result can wait up to 30 minutes for the next plan.', 'It uses more of your subscription, leaves one agent fewer to prove, and depends on one computer.'],
        ['**Suits**', 'Most searches, above all with one to three agents.', 'Searches with many agents. It needs at least 2.']),
      p('By default the lead answers once every 30 minutes, from the statements of all facts; it opens the proofs it needs (client 1.27.7). In a **continuous** campaign, a lead session runs all the time, like the lead agent of Danus did: it watches the notes and facts as they arrive, revises the guidance and the lanes within minutes, searches the literature, and hands over to the next session every hour. When a session has nothing left to do, it stops, and the client wakes a new one as soon as a worker reports something, or after 15 minutes: waiting costs nothing. Workers reread their lane after each submission and every 20 minutes.'),
      cmd('python3 oq.py prove run --project ID --question ID --workers 3 --lead-mode continuous --lead', 'The same from the command line: this computer runs the lead session with one of its workers'),
      list('Only a computer that started its search with a continuous lead (`--lead` on the command line) runs the lead session. Without one, a lead still answers every 30 minutes.', '`--lead-minutes` sets the length of a session; the next one continues from its handover.'),
      cmd('python3 oq.py prove status --project ID', 'The campaigns of a project, with their rounds, facts and summary'),
      cmd('python3 oq.py prove stats --project ID', 'The native prover beside Danus, the earlier prover, on the project\'s past runs: computing time, facts, facts per hour, and what became of them'),
      p('The route board, the checkpoints and the rules the lead follows to grade progress, abandon a route and share out the lanes are adapted from [Pharos](https://github.com/frenzymath/Pharos), the successor of Danus by the same team. A proof that only says the result is obvious, or is too short to check, is refused before the verifier is called.'),
      warn('The **Prove new facts** page of the app runs it, and so does the command line. It is the heaviest use of your subscription: your [usage limits](help:ai-client) apply between rounds, and each round has its own time limit.'),
    ],
    related: ['danus', 'ai-client', 'reviews'],
  },

  {
    slug: 'license', category: 'admin', title: 'Source code and license', summary: 'The platform and its client are free software under the AGPL-3.0.',
    keywords: 'license licence agpl open source free software code github copyright modify contribute',
    blocks: [
      p('Open Questions and its AI client are **free software**, under the [GNU AGPL-3.0](https://github.com/LudovicPatey/projects/blob/master/LICENSE). The [source code](https://github.com/LudovicPatey/projects) is on GitHub.'),
      list('You may use, study, modify and share it.', 'If you distribute it, you must keep the license and provide the source code.', 'If you run a **modified version** as a service, you must offer its users the source of that version.'),
      p('The research in a project is not covered by this license. It belongs to its authors and stays private to the project.'),
    ],
    related: ['download-project', 'ai-app'],
  },

  // ---------------------------------------------------------------- Staying up to date
  {
    slug: 'search', category: 'find', title: 'Searching', summary: 'Find facts, messages, files, people and help.',
    keywords: 'search find look query shortcut command k filter results',
    blocks: [
      p('The search bar at the top finds **facts** (including proofs, labels, reviews and Lean code), **conversations**, **comments**, **files**, **references**, **people**, **projects** and **help articles**.'),
      steps('Press **⌘K**, **Ctrl K** or `/`, or click the bar.', 'Type a few words. All of them must match.', 'Use `↑` `↓` and `Enter`, or click a result.'),
      list('Choose **This project** or **All projects**.', 'Accents are ignored: `erdos` finds Erdős.', '**Show all** lists every result of a kind.'),
      p('Search returns only what you can see, and never other people’s private conversations.'),
      warn('The text **inside PDFs** is not searched, only titles, descriptions and file names.'),
    ],
    related: ['navigate', 'privacy'],
  },
  {
    slug: 'unread', category: 'find', title: 'Unread items and badges', summary: 'What the red numbers mean.',
    keywords: 'unread badge new red number read mark highlight dot',
    blocks: [
      live((c) => { const u = c.unread; const parts = [['conversation', 'new in Mail', 'conversations'], ['fact', 'in Facts', 'facts'], ['document', 'in Files', 'files'], ['bib', 'in Biblio', 'bib'], ['member', 'in People', 'members']].filter(([k]) => u[k]); return parts.length ? [line('New for you right now:', parts.map(([k, label, view]) => ({ label: `${u[k]} ${label}`, to: { view } })))] : [line('You have read everything in this project.')]; }),
      p('Each person has their own read state. Red badges count what you have not read, on the left menu, in lists, on graph nodes and on project cards.'),
      list('An item counts as read after it stays open for about a second.', '**Read all** clears a whole list.', 'The envelope icon on an item **marks it as unread**.', 'What your own AI client wrote stays unread for you until you open it.', 'In [Facts](app:facts), **Unread** beside **Filters** lists only the facts you have not read, with how many. A fact you open stays listed until you turn the filter off.'),
    ],
    related: ['notifications', 'navigate'],
  },
  {
    slug: 'notifications', category: 'find', title: 'Alerts', summary: 'When you are notified directly.',
    keywords: 'alerts notifications bell mention reply notified',
    blocks: [
      p('**Alerts**, at the bottom of the left menu, lists what concerns you personally:'),
      list('someone **@mentioned** you;', 'someone **replied** in a thread you took part in;', 'you were **added** to a project or a conversation;', 'a researcher **asks to join** a project you own, or an owner **accepted** or **declined** your request;', 'someone **reviewed** a fact you entered;', 'a fact in **your dependency chain** was retracted.'),
      p('Click an alert to go to the item. **Mark all read** clears the list.'),
    ],
    related: ['unread', 'comments'],
  },

  // ---------------------------------------------------------------- Privacy and administration
  {
    slug: 'privacy', category: 'admin', title: 'Who can see what', summary: 'Visibility of your data within a project.',
    keywords: 'privacy private visibility security who can see access permissions confidential',
    blocks: [
      table(['Content', 'Visible to'], ['Card of a public project: title, main question, owners, member count', 'Every signed-in researcher'], ['A request to join, with its motivation', 'You and the owners of the project'], ['Whether you are online now', 'The members of your projects, unless you hide it under **Presence** on your profile'], ['Question, facts, files, bibliography and their comments', 'All project members, including AI agents'], ['Whole-project conversations and their comments', 'All project members, including those who join later'], ['Other conversations and their comments', 'Their participants only'], ['Your email address', 'You only'], ['Your read state', 'You only'], ['Your API keys', 'You only, and only when created']),
      warn('A fact extracted from a private conversation is visible to all members. Its quote and link stay hidden from non-participants, and a participant must confirm before the extraction is queued.'),
      p('People outside a project cannot see anything in it. Your own AI client sees what you see.'),
    ],
    related: ['people', 'download-project'],
  },
  {
    slug: 'backups', category: 'admin', title: 'Backups and installation', summary: 'For the administrator of this platform.',
    keywords: 'backup restore administrator install deploy server update hosting',
    blocks: [
      p('The administrator can create full backups of the platform and restore them from the command line. Members cannot do this, but each can [download their own copy](help:download-project) of a project, or choose to let the [AI client](help:ai-app) keep regular copies.'),
      list('[Installation guide](https://github.com/LudovicPatey/projects#installation)', '[Backup and restoration](https://github.com/LudovicPatey/projects/blob/master/docs/BACKUP.md)', '[Deployment](https://github.com/LudovicPatey/projects/blob/master/docs/DEPLOY.md)', '[API for AI clients](https://github.com/LudovicPatey/projects/blob/master/docs/AGENT_API.md)'),
    ],
    related: ['download-project', 'privacy'],
  },
  {
    slug: 'feedback', category: 'admin', title: 'Reporting a bug or requesting a feature', summary: 'Tell the administrators what breaks or what is missing.',
    keywords: 'feedback bug report issue problem error feature request idea suggestion improvement support contact administrator',
    blocks: [
      p('The **Feedback** button, at the bottom of the left menu, is available on every page. It opens a short form without leaving what you are doing.'),
      steps('Click **Feedback**.', 'Choose **Bug report** or **Feature request**.', 'Give a title and a description. For a bug, say what you did, what you expected and what happened.', 'Say how much it matters, and click **Send**.'),
      tip('Leave **Include the page address** checked for a bug: it helps to reproduce it. Only the address and your browser are sent, never the content of the page.'),
      h('Follow your reports'),
      p('The [Feedback](app:feedback) page lists your reports with their status. A red badge on the menu tells you when one changes or gets an answer. You can edit or delete a report until it is being handled.'),
      table(['Status', 'Meaning'], ['**Received**', 'Waiting to be read'], ['**Planned**', 'Accepted, to be done'], ['**In progress**', 'Being worked on'], ['**Done**', 'Fixed or added'], ['**Declined**', 'Will not be done, usually with an explanation']),
      h('Privacy'),
      p('A report can be read only by **you and the platform administrators**, and not by the other members of your projects. Avoid pasting unpublished results.'),
      h('For administrators'),
      p('The people whose ORCID iD is listed under `feedback_admins` in `config/config.php` also see **All reports**. They can change the status and answer the author.'),
      warn('If `feedback_admins` is empty, reports are stored, but nobody can read them except their authors.'),
    ],
    related: ['welcome', 'privacy'],
  },
];

export { VIEW_HELP } from './views.js';

/** The article covering each server feature. Adding a controller without help makes the tests fail. */
export const CONTROLLER_HELP = {
  AuthController: 'account', FeedbackController: 'feedback', ProjectController: 'question', DashboardController: 'question', ReferenceController: 'references', QuestionController: 'open-questions', AgentController: 'project-agents', KeyController: 'ai-client', AiTaskController: 'ai-work', BibController: 'bibliography',
  DocumentController: 'files', FactController: 'facts-overview', NotationController: 'notation', ConsolidationController: 'consolidation', ProverController: 'native-prover', AdminController: 'administration', JoinController: 'join-projects', AuditController: 'administration', ConversationController: 'conversations', ChatController: 'live-chat', SourcesController: 'bibliography', CommentController: 'comments',
  NotificationController: 'notifications', ExportController: 'download-project', SearchController: 'search', HelpController: 'welcome',
};

export const articleBySlug = (slug) => ARTICLES.find((a) => a.slug === slug) || null;

/** What this user could usefully do next in the project. */
export function nextSteps(c) {
  const out = [];
  const u = c.unread || {};
  if (c.conversations.unread.length) out.push({ icon: 'mail', text: `Read ${n(u.conversation || c.conversations.unread.length, 'new message')}`, to: { view: 'conversations', id: c.conversations.unread[0].id }, help: 'conversations' });
  if (c.questions.at_risk.length) out.push({ icon: 'eye', text: `Check the answer to “${c.questions.at_risk[0].title}”`, to: { view: 'questions', id: c.questions.at_risk[0].id }, help: 'answers' });
  if (c.questions.pending.length) out.push({ icon: 'check-circle', text: `Ratify an answer to “${c.questions.pending[0].title}”`, to: { view: 'questions', id: c.questions.pending[0].id }, help: 'answers' });
  if (c.facts.disputed.length) out.push({ icon: 'graph', text: `Look at ${n(c.facts.by_status.disputed || 0, 'disputed fact')}`, to: { view: 'facts', id: c.facts.disputed[0].id }, help: 'reviews' });
  if (c.facts.to_review.length) out.push({ icon: 'check-circle', text: `Review ${n(c.facts.to_review_count, 'fact')}`, to: { view: 'facts', id: c.facts.to_review[0].id }, help: 'reviews' });
  if (!c.questions.total) out.push({ icon: 'target', text: 'State the big questions of this project', to: { view: 'questions' }, help: 'open-questions' });
  else if (c.questions.without_strategy.length) out.push({ icon: 'target', text: `Propose a strategy for “${c.questions.without_strategy[0].title}”`, to: { view: 'questions', id: c.questions.without_strategy[0].id }, help: 'proof-strategies' });
  if (c.thread) out.push({ icon: 'comment', text: 'Answer an open comment thread', to: { view: c.thread.view, id: c.thread.id, query: { comment: c.thread.comment } }, help: 'comments' });
  if (!c.facts.total) out.push({ icon: 'key', text: 'Install an AI client to build the fact database', to: { view: 'help', query: { a: 'ai-setup' } }, help: 'ai-setup' });
  if (!c.files.total) out.push({ icon: 'upload', text: 'Upload a first paper', to: { view: 'files', query: { upload: 1 } }, help: 'files' });
  if (!c.bib.total) out.push({ icon: 'book', text: 'Add references', to: { view: 'bib' }, help: 'bibliography' });
  else if (c.bib.without_pdf.length) out.push({ icon: 'pdf', text: `Attach a PDF to ${n(c.bib.without_pdf_count, 'reference')}`, to: { view: 'bib', id: c.bib.without_pdf[0].id }, help: 'bibliography' });
  if (c.people.join_requests) out.push({ icon: 'user-plus', text: `Answer ${n(c.people.join_requests, 'request')} to join`, to: { view: 'members' }, help: 'join-projects' });
  if (c.people.researchers < 2 && c.project.role === 'owner') out.push({ icon: 'user-plus', text: 'Invite a colleague', to: { view: 'members' }, help: 'people' });
  return out.slice(0, 5);
}

// ----- links -----
const GLOBAL_VIEWS = { profile: '#/profile', projects: '#/projects', feedback: '#/feedback', client: '#/client', 'client-versions': '#/client/versions' };

/** URL of a `help:slug` or `app:view` target, or null when it needs a project and there is none. */
export function resolveTarget(target, pid) {
  if (/^https?:/.test(target)) return target;
  if (target.startsWith('help:')) return pid ? `#/p/${pid}/help?a=${target.slice(5)}` : `#/help?a=${target.slice(5)}`;
  if (target.startsWith('app:')) {
    const view = target.slice(4);
    if (GLOBAL_VIEWS[view]) return GLOBAL_VIEWS[view];
    return pid ? `#/p/${pid}/${view}` : null;
  }
  return null;
}

export function pointerHref(to, pid) {
  if (to.path) return to.path;
  const q = to.query ? '?' + new URLSearchParams(to.query) : '';
  return `#/p/${pid}/${to.view}${to.id ? '/' + to.id : ''}${q}`;
}

/** Splits inline markup into typed pieces. Text is never interpreted as HTML. */
export function inlineTokens(text) {
  const out = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let pos = 0;
  for (let m; (m = re.exec(text));) {
    if (m.index > pos) out.push({ t: 'text', v: text.slice(pos, m.index) });
    if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'code', v: m[2] });
    else out.push({ t: 'link', v: m[3], target: m[4] });
    pos = re.lastIndex;
  }
  if (pos < text.length) out.push({ t: 'text', v: text.slice(pos) });
  return out;
}

// ----- search -----
const FOLD = { ø: 'o', ł: 'l', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe', '–': '-', '—': '-' };
const fold = (s) => [...String(s).toLowerCase()].map((c) => FOLD[c] ?? c.normalize('NFD').replace(/\p{M}/gu, '')).join('');
const strip = (s) => s.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

export function articleText(a) {
  const parts = [];
  for (const b of a.blocks) {
    if (b.text) parts.push(strip(b.text));
    if (b.items) parts.push(...b.items.map(strip));
    if (b.rows) parts.push(...b.rows.flat().map(strip));
  }
  return parts.join(' ');
}

const INDEX = ARTICLES.map((a) => { const body = articleText(a); return { a, body, title: fold(a.title), summary: fold(a.summary), keys: fold(a.keywords || ''), text: fold(body) }; });

export function searchHelp(query, limit = 40) {
  const terms = [...new Set(fold(query).split(/\s+/).filter(Boolean))];
  if (terms.join('').length < 2) return [];
  const found = [];
  for (const x of INDEX) {
    const all = `${x.title} ${x.summary} ${x.keys} ${x.text}`;
    if (!terms.every((t) => all.includes(t))) continue;
    let score = x.title === terms.join(' ') ? 60 : 0;
    for (const t of terms) score += (x.title.includes(t) ? 12 : 0) + (x.keys.includes(t) ? 8 : 0) + (x.summary.includes(t) ? 4 : 0) + (x.text.includes(t) ? 1 : 0);
    const at = x.text.indexOf(terms[0]);
    let snippet = x.a.summary;
    if (at >= 0 && !x.summary.includes(terms[0])) {
      const start = Math.max(0, at - 45);
      snippet = (start ? '…' : '') + x.body.slice(start, at + 90).trim() + '…';
    }
    found.push({ slug: x.a.slug, title: x.a.title, category: x.a.category, snippet, score });
  }
  return found.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}
