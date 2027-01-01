// What each version of the AI client brought: shown on the site at #/client/versions. The newest comes first; `new` lists features and
// improvements, `fixed` lists bugs, each in one sentence a member understands. A version is released only with its entry here
// (tests/client-changelog.test.mjs compares the first one with VERSION in client/oq.py).
export const CLIENT_VERSIONS = [
  { version: '1.27.18', date: '2027-01-01', title: 'Allow file access works on more Windows computers', new: [], fixed: [
    'On some Windows computers, **Allow file access** ended with **CreateProcessWithLogonW failed: 267**: the protected account of ChatGPT could not enter the folder the client had just made for it. The client now opens its work folder to this account itself, and checks again for up to three minutes while Windows finishes. If you saw this error, start the new version: no new setup is needed.',
    'When that check failed, the client kept its own folder, with your platform key, out of ChatGPT\u2019s reach only from its next start. It now does so before the check.',
  ] },
  { version: '1.27.17', date: '2026-12-31', title: 'Chosen facts are followed to the end', new: [], fixed: [
    'When **oq.py run --fact** corrects a statement, it now also reads again the facts that relied on the old one, so that they rely on the new one. Before, they waited for another run.',
    'While a proof search was adding facts, a check left over from a first batch was not handed out, so a repaired proof of a chosen fact could stay **disputed**. It is now checked in the same run.',
  ] },
  { version: '1.27.16', date: '2026-12-31', title: 'Repair only the facts you choose', new: [
    'In a terminal, **oq.py run --once --fact 12719** works on the facts you name and leaves everything else waiting: it answers the objections to their proofs, corrects their statements, and checks the result. Repeat **--fact** for several. Before, the client took the waiting repairs in the platform\u2019s order, so settling a few disputed facts could use your subscription on many others.',
  ], fixed: [] },
  { version: '1.27.15', date: '2026-12-30', title: 'A verified proof survives a moment of trouble on the site', new: [], fixed: [
    'When the site answered with an error at the moment a proof search recorded a **verified proof**, a cited result or a check, that work was lost. The client now sends it again for almost a minute, and the site records it only once.',
  ] },
  { version: '1.27.14', date: '2026-12-30', title: 'Good proofs are no longer disputed for matters of writing', new: [], fixed: [
    'When a computer checks a proof of another one again, it now refuses it only for a **defect of substance**: a false claim, or a gap that needs a new idea. Points of writing, such as a missing citation, an undefined symbol, a numbering or a flaw in a remark, are listed on the fact with their correction, and the fact stays usable. Before, more than half of these checks disputed the fact, and the search lost all that rested on it.',
  ] },
  { version: '1.27.13', date: '2026-12-30', title: 'ChatGPT can open files on Windows', new: [
    'On Windows, ChatGPT could not open files, so a task with a large document could fail. The client now asks for this permission on the **Home** and **Prove new facts** pages, with the button **Allow file access**, which is also under **Accounts**. In a terminal, run **py oq.py file-access allow**. It is needed once: Windows asks for an administrator\u2019s permission, then the client checks that a file opens, without using any AI.',
  ], fixed: [
    'The form of a new proof search now says how to give the agents a document: they cannot open a file or a link named in the instructions, so upload it on the project\u2019s **Files** page first.',
    'When a computer checks a proof of another one again, it no longer refuses it only because a well-known result is used without a citation. It names the missing citation instead. A result that is false, doubtful or misused is still refused.',
    'A round that ends while the site is being updated is now recorded: the client tries for almost two minutes instead of four seconds. Before, its work was kept, but the round still showed as running for hours.',
  ] },
  { version: '1.27.11', date: '2026-12-30', title: 'The client knows at once when a new version is out', new: [
    'The site names its client version in each reply, so a client hears of a new version at its next exchange with the site, within a few minutes at most, instead of half an hour. It updates as soon as the rounds and tasks in progress have ended. The AI never sees this, and it uses none of your usage.',
    'A new proof search looks for an update first, so that its first round is not made with an old version.',
  ], fixed: [] },
  { version: '1.27.10', date: '2026-12-30', title: 'A proof search that keeps failing stops, and says why', new: [
    'A proof search now stops after repeated failures: three failed plans of its main agent in a row, or three failed rounds of its agents (two for each agent when there are several). It shows the last error, and the newer version to install when there is one. Everything found is kept.',
    'An owner of the project can stop a proof search on another member\u2019s computer, from its question on the site or with **oq.py prove stop --campaign 6 --round 1151**. The member sees who stopped it and why, and can start it again. **oq.py prove runs --campaign 6** lists who works on a search.',
    'Several computers on the same question work together better: their main agents plan in turn, for the agents of all of them, and when a plan fails on one computer, another writes it at once instead of half an hour later.',
    'They also check each other\u2019s proofs: a fact that only the AI of its author\u2019s company checked is checked again on a computer whose AI comes from another company, and the check is recorded on the fact.',
    'The client looks for a new version every half hour. When updates install themselves, a proof search no longer keeps the old version until it ends: its agents finish their rounds, the client updates, and the search goes on. In a terminal, the client now updates itself too, between two rounds or two tasks (**oq.py update --auto off** turns it off).',
  ], fixed: [
    'A computer that sleeps, crashes or loses its network during a search no longer keeps the main agent\u2019s role or its task from the others: they take over after ten minutes.',
    'A new plan no longer sends a second computer to the task that the first one is still working on.',
    'One main agent can no longer end a search by itself while other computers work on it.',
  ] },
  { version: '1.27.9', date: '2026-12-30', title: 'Proofs left in the notes of a search can become facts', new: [
    '**oq.py prove notes --campaign 6** lists what the agents of a proof search wrote down, and **--note 5979** prints a note whole. Agents sometimes leave a full proof there, when they could not submit it.',
    '**oq.py fact add** adds a proof found outside a proof round to the facts, under the AI that wrote it, together with the check another AI made of it. Without a check it adds nothing.',
  ], fixed: [] },
  { version: '1.27.8', date: '2026-12-30', title: 'Long proof searches plan from their latest notes', new: [
    'An agent of a proof search can read a note whole, by its number. Before, it saw only the first 4,000 characters, so a proof kept in a note had to be partly rebuilt.',
  ], fixed: [
    'In a search with more than 2,000 notes, each round began with the oldest 2,000 only: the main agent planned from old notes, and the agents saw the newest ones a few minutes later. Every round now begins with all of them.',
    'On Windows with ChatGPT, the plans of a long search could all fail with “The JSON was too large to include in the prompt”. The main agent now receives shortened notes when they are long, and opens the ones it needs.',
  ] },
  { version: '1.27.7', date: '2026-12-30', title: 'The main agent reads proofs, and you choose how it plans', new: [
    'The main agent of a proof search can now open any fact in full, with its proof, and search the facts and the notes before it writes its plan. Before, it saw statements only, so it could not follow an instruction such as “compare the proofs of these two facts”. It still only reads: it creates no fact.',
    'On **Prove new facts**, under **Advanced**, **How the main agent plans** lets you keep a **periodic** main agent, the default, or choose a **continuous** one, with what each is good for. A continuous main agent was possible from the command line only.',
  ], fixed: [
    'When the time of a search is over, a continuous main agent that was waiting for news now ends at once. It could keep the search open until the end of its session.',
  ] },
  { version: '1.27.6', date: '2026-12-30', title: 'Instruct any proof search from the command line', new: [
    '**oq.py prove instruct --campaign 6 --text "Read fact 12 before planning."** tells the main agent of a proof search what to change. It works for every search of your projects, also those started from the command line, which have no conversation. For a longer text, use **--file**.',
    '**oq.py prove instructions --campaign 6** shows what the main agent was told, by whom, and what it answered.',
  ], fixed: [
    'With ChatGPT, a proof search started while the list of models was still loading could check its proofs with a model called “sol”, which ChatGPT refuses. The client now waits for the list, asks again a minute later when it cannot be read, and never sends a name without its version.',
  ] },
  { version: '1.27.5', date: '2026-12-29', title: 'Checks of facts from the command line', new: [
    '**oq.py review ask --fact 12** asks for an independent review of a fact, as its **AI** menu does. Give **--fact** several times for several facts.',
    '**oq.py review record** puts on a fact a check made elsewhere, with its report and the exact model that made it, so that it is not lost. A check by the model that wrote the fact is shown as such, and never counts as independent.',
    '**oq.py review show --fact 12** lists the reviews of a fact; add **--full** for their reports.',
  ], fixed: [] },
  { version: '1.27.4', date: '2026-12-27', title: 'An independent opinion when a search stalls', new: [
    'After two plans in a row without substantial progress, a proof search now asks an adviser before its next plan. The adviser reads the problem and the routes tried, but not the main agent’s plans, and proposes other approaches. It is the AI that checks the proofs, or a fresh session of the same AI if you have only one.',
    'The main agent stays in charge: it says which proposals it takes up, and why not the others. The advice is kept with the plan, in the strategy of the question, under the name of the model that gave it.',
  ], fixed: ['With Claude, a stalled search got no fresh plan in version 1.27.3, because Opus 5.6 is both the usual and the strongest model.'] },
  { version: '1.27.3', date: '2026-12-27', title: 'Models chosen by their strength in mathematics', new: [
    'The adaptive main agent and sub-agents of a proof search now choose among the models your account offers, from their measured strength on research mathematics and their cost. With ChatGPT, that is still Sol, then Astra for the hard tasks. With Claude, it is Opus 5.6 for everything: on the same problems it did better than Fable 5.2, at a fraction of the cost.',
    'If Claude’s safety check moves a round from Opus 5.6 to an earlier version, Fable takes the hard rounds for six hours. The search says so.',
  ], fixed: [] },
  { version: '1.27.2', date: '2026-12-27', title: 'Proof searches with ChatGPT', new: [], fixed: [
    'With GPT-6.2 Sol as main agent, the plans of a proof search failed with “The AI did not confirm it read lead.json”: the AI had been told to run no command, and ChatGPT opens a file only through one. It is now told that it may read the files of its task, and nothing else.',
    'After a ChatGPT limit, the work could wait up to an hour after the limit had reset. It now resumes when your ChatGPT account says that the limit ends.',
  ] },
  { version: '1.27.1', date: '2026-12-26', title: 'An adaptive main agent', new: [
    'The main agent of a proof search is now adaptive by default, like the sub-agents: Opus (or Sol) writes the plans, and after two plans in a row without substantial progress, Fable (or Astra) writes the next one, once, with a fresh look at the problem. To keep one model for every plan, choose it under **Advanced**.',
    'Every request to the AI now begins by saying that it is research in pure mathematics. Claude’s safety check sometimes takes mathematics for something else and moves the work to an earlier model: this should make it rarer, and the client still tells you when it happens.',
  ], fixed: [] },
  { version: '1.27.0', date: '2026-12-24', title: 'Several proof searches and several agents at once', new: [
    '**Prove new facts** opens on the list of your proof searches. Start as many as eight at the same time: each has its own question, main agent, conversation, time and **Stop**.',
    'A proof search works on one question, chosen in the tree of the project’s questions, so that its main agent thinks about that question only. For several questions, start a search for each.',
    '**Agents working at the same time**, on Home, sets how many tasks this computer does at once, of any kind: notation, rewrites, reviews and the rest. It is one by default, and Home shows what each agent is doing.',
    'A search in progress during the update goes on, as the first of the list.',
    'From the command line: **oq.py run --agents 3** and **oq.py limits --agents 3**. **oq.py prove run** now needs one **--question**; run it several times for several searches.',
  ], fixed: [
    'On Home, formulas in the title of a task were shown as raw LaTeX between dollars.',
    'On Limits, **Working hours** was marked as changed when it was at its default, all day.',
    'A task that needed something missing on this computer, such as a tool to read PDFs, stopped all the background work. It now goes back to the queue for another computer, and the rest goes on.',
    'After the computer slept, a proof search in progress could look ended for a moment, and an update could interrupt it.',
    'The AI page of a project showed only one of the tasks a computer had under way. It now shows them all.',
  ] },
  { version: '1.26.54', date: '2026-12-24', title: 'A main agent that judges the whole search', new: [
    'At each plan of a proof search, the main agent names the one obstacle left, says which rounds moved it and which only went around it, and since when it has not moved. When the last plan did not move it, the first task attacks it directly or tries a really different idea.',
  ], fixed: [
    'Correct proofs were refused because they used a term defined only in their task or in another proof, which the verifier does not read. The AI is now told what the verifier sees, and to leave out remarks that its proof does not establish.',
    'In a proof search, the title of a fact longer than 255 characters was cut in the middle of a sentence. The AI is now asked for a shorter title before its proof is checked.',
  ] },
  { version: '1.26.53', date: '2026-12-23', title: 'Workers know what the others proved', new: [], fixed: [
    'In a proof search, an AI could prove again what another one had just proved on a different lane, since it was told only of the earlier rounds on its own. Each round now starts with the facts every lane proved since the main agent’s plan, and the AI sees the new ones as it works.',
    'A proof search started from the command line stopped at the daily caps of background tasks. As in the app, only its own running time, your working hours and your subscription’s limits now stop it.',
    'A correct proof was refused when it named a fact without citing it, since the verifier could not read that fact. The verifier now reads it, and when the proof relies on it, it is added to the facts the proof uses.',
    'Started from the command line on a question already being searched, a proof search ignored the instructions given with --goal without a word. It now says that they are not used, and how to give new ones.',
    'In the conversation with the main agent, a label made of stars in parentheses, used twice on a line, disappeared, and the text between the two was shown in bold.',
  ] },
  { version: '1.26.52', date: '2026-12-23', title: 'Who wrote a fact, and what it repairs', new: [
    'When a proof search proves again a result that was refused, the new fact names the one it repairs. Both pages link to each other, and the refused fact stays as it is.',
  ], fixed: [
    'When Claude Code moved a round of a proof search to an earlier model, its facts and notes kept the name of the model planned. They now name every model that worked in the round, and none of these counts as an independent check of them.',
  ] },
  { version: '1.26.51', date: '2026-12-22', title: 'Settings you can compare with the defaults', new: [
    'Each setting that differs from its default is marked, with the default beside it, on Work, Limits and in a new proof search. **Reset to defaults** puts them all back.',
    'A setting left at its default follows the default of each new version. The ones earlier versions had saved are moved once.',
    'Choose how long the model reasons on each kind of work. With Claude, it is high for repairs of proofs, corrected statements and Lean, and medium for the rest.',
    '@AI questions are answered by Opus instead of Sonnet by default.',
    'The site lists what each version of the client changed.',
  ], fixed: [
    'After Claude Code moved one run from Opus 5.6 to Opus 5.5, as its safety check does at times on mathematics, every task and new proof search stayed on Opus 5.5 for up to a day. The move now concerns that run alone, and Recent work says so.',
  ] },
  { version: '1.26.50', date: '2026-12-22', title: 'Bugs found by a review of the code', new: [], fixed: [
    'A proof search finishing its rounds no longer counted as in progress: it could not be stopped, a second one could start, and an update could interrupt it.',
    'A search was not taken up again after a quick restart of the app, and two clicks could start two searches.',
    'A network failure could lose the plan of the main agent. It is now sent again.',
    'Instructions sent while the main agent was working could be missed.',
    'A usage limit whose reset time had just passed could hold the work until the next day.',
  ] },
  { version: '1.26.49', date: '2026-12-22', title: 'Opus 5.6 and Sonnet 5.6', new: [
    'Opus 5.6 and Sonnet 5.6. They need Claude Code 2.1.354: Accounts offers its update.',
    'No default is a fixed version any more: ChatGPT’s Sol, Astra, Terra and Luna follow the newest version your account offers.',
  ], fixed: [
    'After an update of Claude Code, a proof search could stay on the previous model.',
    'An exact model typed for one proof search became the default of the next ones.',
  ] },
  { version: '1.26.48', date: '2026-12-22', title: 'Subscription only means subscription only', new: [], fixed: [
    'When the Claude subscription login expired, Claude Code could go on with a paid Console login saved on the computer. Unless you allow the API, that login is no longer used, and the work waits for you to sign in.',
  ] },
  { version: '1.26.47', date: '2026-12-22', title: 'Adaptive sub-agents', new: [
    'The sub-agents of a proof search adapt: the usual model starts each task, and the stronger one takes the hard ones, for at most half of the rounds.',
    'A **Sign in** button on Home, in the proof search and on Accounts when a login has expired, and **Sign in again** to renew one early.',
  ], fixed: [
    'An expired Claude or ChatGPT login made work fail. The work now pauses and goes on by itself after the sign-in.',
  ] },
  { version: '1.26.46', date: '2026-12-22', title: 'No task proved twice', new: [
    'The plan of a proof search shows the outcome of each finished task, and a new plan is made as soon as all are finished.',
  ], fixed: ['A task of the plan that was finished could be given to another agent, which did it again.'] },
  { version: '1.26.45', date: '2026-12-22', new: [], fixed: [
    'The lists of models of a proof search offered only the saved model.',
    'A client at work on a long task, or on a search started from a terminal, was shown as offline on the site.',
  ] },
  { version: '1.26.44', date: '2026-12-19', new: [], fixed: [
    '**Stop now** left some AIs of a proof search working, and the next search could wait up to 90 minutes for its main agent. It now ends them all.',
  ] },
  { version: '1.26.43', date: '2026-12-19', title: 'Every route of a proof search is kept', new: [
    'A route is closed for good only when a proved fact rules it out; otherwise it is set aside, and reviewed when another model takes over.',
    'The strategy a proof search writes on a question is shown as a structured plan.',
  ], fixed: ['Routes left out of an answer of the main agent disappeared from the plan.'] },
  { version: '1.26.42', date: '2026-12-19', new: [], fixed: [
    'A round in which ChatGPT stopped without using any tool failed at once. It is started once more.',
  ] },
  { version: '1.26.41', date: '2026-12-17', new: [
    'The facts of a proof search come in pages of 25.',
    'The questions to choose from are loaded as soon as the app opens.',
  ], fixed: ['The search field of the facts, and a missing daily cap on Home, were badly laid out.'] },
  { version: '1.26.40', date: '2026-12-17', new: [
    'The form of a new proof search is clearer: project and goal side by side, a wide question tree, optional instructions on their own line.',
  ], fixed: ['Buttons were cut in the middle of a word in small windows, and fields stood too close together.'] },
  { version: '1.26.39', date: '2026-12-16', title: 'Choose the questions of a proof search', new: [
    'Check the questions to work on in a tree. Each is a goal by itself: its sub-questions count only if you check them too.',
  ], fixed: [] },
  { version: '1.26.38', date: '2026-12-16', new: [
    'A proof search reads only the facts that changed: a large project used to take 105 MB at each reading.',
    'The unused files of the former proof engine, Danus, are deleted from the computer.',
  ], fixed: [] },
  { version: '1.26.37', date: '2026-12-16', title: 'Reliability', new: [
    'Each proof search can be stopped on its own from the command line.',
    'The agents of one computer share one reading of the project.',
  ], fixed: [
    'A failed automatic update said nothing. It is shown on the Updates panel.',
    'A task too large for the AI is refused at once with its size, before any AI time is spent.',
  ] },
  { version: '1.26.36', date: '2026-12-16', title: 'Reliability', new: [], fixed: [
    'Two parts of the client writing at once could lose your preferences or limits.',
    'A network failure could stop the work or an agent, and lose a finished result. Results are now sent again.',
  ] },
  { version: '1.26.35', date: '2026-12-16', new: ['Agents know how much time their round has left, and save their work before it ends.'], fixed: [
    'A proof search could crash when it was stopped.',
    'The file that keeps the state of a search grew to 85 MB.',
  ] },
  { version: '1.26.34', date: '2026-12-15', new: [
    'Agents search the facts better: Chinese text, Greek letters and plurals are read, and the results list the facts they build on.',
  ], fixed: [] },
  { version: '1.26.33', date: '2026-12-15', new: [
    'Each round starts with the facts the current plan relies on.',
    'The former proof engine, Danus, is removed: the platform’s own prover does all the proof searches.',
  ], fixed: [] },
  { version: '1.26.32', date: '2026-12-15', new: [], fixed: [
    'Some rounds worked without their tools: nothing they did was kept, and they were counted as done.',
    'Background tasks no longer load the connectors of your claude.ai account.',
  ] },
  { version: '1.26.31', date: '2026-12-15', new: [], fixed: [
    'Instructions given when starting a search on a goal already under way reached no agent.',
    'The facts closest to the question could be missing from what an agent starts with.',
  ] },
  { version: '1.26.30', date: '2026-12-15', title: 'Steer a proof search', new: [
    'Send instructions to the main agent during a search. It applies or declines each one, and answers.',
    'See the facts a search produced and those it took into account.',
    'A search is shown as one card, with its state, conversation and facts.',
  ], fixed: ['On a large project, the main agent saw only the 400 newest facts.'] },
  { version: '1.26.29', date: '2026-12-15', new: [
    'Facts are rewritten in the project notation by a lighter model, and a strong model checks each rewrite. Each task gets only the notation it needs.',
  ], fixed: [] },
  { version: '1.26.28', date: '2026-12-14', new: ['The app starts faster.'], fixed: [] },
  { version: '1.26.27', date: '2026-12-14', new: [
    'Formulas are displayed in the conversation with a proof search, also without a connection.',
    'The limits that apply to a search are shown in its form.',
  ], fixed: ['The page lost the keyboard focus and unsent drafts when it refreshed.'] },
  { version: '1.26.26', date: '2026-12-13', new: [
    'Choose the model and the effort of the main agent and of the sub-agents separately.',
    'Your conversation with the main agent is saved in Mail.',
  ], fixed: [] },
  { version: '1.26.24', date: '2026-12-11', new: [], fixed: ['When the AI did not read a task whose source is large, the task failed. It is asked again with the task in its prompt.'] },
  { version: '1.26.23', date: '2026-12-11', new: [], fixed: ['Tasks with a lot of data made prompts too large for the AI.'] },
  { version: '1.26.22', date: '2026-12-10', new: ['Opus is the default for extracting facts and finding references.'], fixed: [] },
  { version: '1.26.21', date: '2026-12-10', new: [], fixed: ['The limit of one Claude model, such as Fable, stopped all of Claude. Only that model waits now, until the date Claude gives.'] },
  { version: '1.26.20', date: '2026-12-10', new: [
    'Claude models are named with the version they run now.',
    'A warning when a proof search is set to a weaker model.',
  ], fixed: ['A model Claude Code does not know made tasks fail. The task is given back, and the app asks for another model.'] },
  { version: '1.26.19', date: '2026-12-09', new: ['The main agent reads the strategies of the related questions, so as not to try the same route twice.'], fixed: [
    'A proof search could cite again, as a new fact, a result the project already had.',
  ] },
  { version: '1.26.18', date: '2026-12-08', new: [
    'Proofs are checked by Opus or Sol by default.',
    'When the other company’s AI cannot check a proof, your main AI checks it in a fresh session. An independent review is still asked for.',
  ], fixed: ['A round cut by a usage limit was recorded as failed. Its facts are kept, and it is recorded as stopped.'] },
  { version: '1.26.17', date: '2026-12-08', new: [
    'Proof searches use the strongest model by default.',
    'The longest task can have no limit.',
  ], fixed: [
    'With ChatGPT, the agents could not use the prover’s tools and found nothing.',
    'The daily caps of background tasks stopped proof searches.',
  ] },
  { version: '1.26.16', date: '2026-12-08', title: 'Prove new facts with nothing to install', new: [
    'Prove new facts runs the platform’s own prover on Mac, Windows and Linux, with no extra installation.',
  ], fixed: [] },
  { version: '1.26.15', date: '2026-12-08', new: [], fixed: ['Setting up proofs failed on a Windows computer in a language other than English.'] },
  { version: '1.26.14', date: '2026-12-08', new: ['ChatGPT installs on Windows without npm.'], fixed: ['Debug recordings contained the e-mail address of the AI account. It is removed, also from earlier recordings.'] },
  { version: '1.26.13', date: '2026-12-08', new: [], fixed: ['A model your account cannot use, or a failed start of ChatGPT, made tasks fail. The task is given back and the client waits.'] },
  { version: '1.26.12', date: '2026-12-08', new: ['The client looks for a new version when it starts, then every 6 hours.'], fixed: ['On Windows, ChatGPT could not read its task files.'] },
  { version: '1.26.11', date: '2026-12-07', new: ['A client that waits for a limit says so on the site, with the reason.'], fixed: [
    'A task the AI had not been able to read ended as done, with no result.',
    'Claude API keys starting with sk-ant-usr were refused.',
  ] },
  { version: '1.26.10', date: '2026-12-04', new: ['Claude’s billing is two questions: what it uses first, and what it does when that cannot be used.'], fixed: ['With **API key only**, Claude could still use the subscription.'] },
  { version: '1.26.9', date: '2026-12-04', new: [], fixed: ['A refused Claude API key looked saved. The reason is now under its field.'] },
  { version: '1.26.8', date: '2026-12-04', new: ['The site shows where a proof search stands while it runs.'], fixed: ['Without a saved API key, a search ended at Claude’s 5-hour limit instead of waiting.'] },
  { version: '1.26.7', date: '2026-12-04', new: [], fixed: ['The strategy of a proof search was not shared before its first fact.'] },
  { version: '1.26.6', date: '2026-12-04', new: ['A proof search says which of the team’s strategies it follows.'], fixed: [] },
  { version: '1.26.5', date: '2026-12-03', new: [], fixed: ['An engine update that failed to start was installed again and again.'] },
  { version: '1.26.4', date: '2026-12-03', new: ['Debug recording, off by default: records what the client does, for an audit of a problem.'], fixed: ['An AI stopped at its time limit could go on working in the background.'] },
  { version: '1.26.3', date: '2026-12-03', new: ['Claude can use an API key, for all its work or only while the subscription is on hold, under a monthly cap in dollars.'], fixed: [] },
  { version: '1.26.2', date: '2026-12-03', new: ['Proof searches with Claude on Windows and Linux too.'], fixed: ['The backup of a large project failed.'] },
  { version: '1.26.1', date: '2026-12-03', title: 'The app updates itself', new: [
    'The desktop app updates its engine without being reinstalled, by default between two tasks.',
  ], fixed: ['A usage limit ended a proof search set to wait for the reset.'] },
  { version: '1.25.9', date: '2026-12-02', new: [], fixed: [
    'A proof search could run with the model of an earlier one instead of the one you chose.',
    'A search whose agents had all failed was shown as running for an hour.',
  ] },
  { version: '1.25.8', date: '2026-12-02', new: ['Claude and ChatGPT each have their own hold: one at its limit leaves the other at work.'], fixed: [
    'The goals of a new proof search could stay empty.',
    'A slow download of the installer was cut.',
  ] },
  { version: '1.25.7', date: '2026-12-02', new: ['The strategy of a proof search shows what later refuted it.'], fixed: [] },
  { version: '1.25.6', date: '2026-12-02', new: [], fixed: ['A proof search dropped unchanged facts that another client had rewritten in the project notation.'] },
  { version: '1.25.5', date: '2026-12-02', new: [], fixed: ['The strategy of a proof search showed an old state.'] },
  { version: '1.25.4', date: '2026-12-02', new: [], fixed: ['A change of the project notation made a proof search drop facts.'] },
  { version: '1.25.3', date: '2026-12-02', new: ['A proof search sends its facts as it finds them, not at the end of a round.'], fixed: ['Agents proved again facts that only a link or an explanation had changed.'] },
  { version: '1.25.2', date: '2026-12-01', new: [], fixed: ['Proof searches with Claude could submit no fact.'] },
  { version: '1.25.1', date: '2026-12-01', new: ['Ready-made settings for a proof search: Suggested, Short try, Long run and Team.', 'A paused search says when it continues.'], fixed: ['Claude’s 5-hour limit made a proof search fail instead of wait.'] },
  { version: '1.25.0', date: '2026-12-01', new: ['When its time is up, a proof search lets each agent finish its round.'], fixed: ['Valid Lean proofs that use the axiom of choice were refused.'] },
  { version: '1.24.0', date: '2026-12-01', title: 'A redesigned app', new: ['Home says what the client is doing, with today’s use against your limits, your projects and the recent work.', 'Light and dark appearance.'], fixed: [] },
  { version: '1.23.4', date: '2026-11-28', new: ['Billing is chosen for each AI.'], fixed: [] },
  { version: '1.23.3', date: '2026-11-28', new: ['The instructions given to the AI suit any field of mathematics.'], fixed: [] },
  { version: '1.23.2', date: '2026-11-28', new: ['Repairs of proofs read the paper the fact comes from.'], fixed: ['The sketch of a proof was extracted as a proof.'] },
  { version: '1.23.1', date: '2026-11-28', new: ['The client tells the platform when it goes on hold, resumes or meets an error.'], fixed: [] },
  { version: '1.23.0', date: '2026-11-28', new: ['The main agent of a proof search keeps every route considered, and takes stock every 4 hours.'], fixed: [] },
  { version: '1.22.11', date: '2026-11-28', new: ['LaTeX documents of checked proofs, compiled on your computer.', 'Lean proofs may assume the facts they depend on.'], fixed: [] },
  { version: '1.22.10', date: '2026-11-27', new: [], fixed: ['A rate limit or an overloaded service made tasks fail for good. The client now waits.', 'The model recorded for an answer could be Claude Code’s helper model.'] },
  { version: '1.22.9', date: '2026-11-27', new: ['While your main AI is at its limit, the other one goes on with the independent reviews.'], fixed: ['**Stop** gave no sign until the task under way had ended.'] },
  { version: '1.22.8', date: '2026-11-27', new: [], fixed: ['On Windows, setting up proofs did not ask for the permission it needs, nor say what stopped it.'] },
  { version: '1.22.7', date: '2026-11-27', new: ['New facts define every technical term they use, and list every fact their proof names.'], fixed: [] },
  { version: '1.22.6', date: '2026-11-27', new: [], fixed: ['Some new facts lost their links to the facts they depend on.'] },
  { version: '1.22.5', date: '2026-11-27', new: [], fixed: ['Claude refused some proof searches because of the wording of their instructions.'] },
  { version: '1.22.4', date: '2026-11-27', new: ['@AI in a comment is an instruction about what the comment is on: a correction, a repair, a search for references and more.'], fixed: [] },
  { version: '1.22.3', date: '2026-11-27', new: ['The AI corrects wrong statements, and reads again the facts that relied on them.'], fixed: [] },
  { version: '1.22.2', date: '2026-11-27', new: ['The Work page has one tab for each AI, with its own models.'], fixed: ['The Advanced section of Limits closed by itself.'] },
  { version: '1.22.1', date: '2026-11-27', new: [], fixed: ['The Mac app could stay open with no window.'] },
  { version: '1.22.0', date: '2026-11-27', new: ['When a review finds a gap, an AI of another company repairs the proof, and the reviewer’s side checks the repair.'], fixed: ['Reviewers judged proofs without the definitions of their terms.'] },
  { version: '1.21.0', date: '2026-11-27', new: ['With Claude and ChatGPT both signed in, each checks the proofs the other wrote.'], fixed: [] },
  { version: '1.20.0', date: '2026-11-26', new: ['A second AI checks the facts rewritten in the project notation, and reads again the uncertain proposals of the consolidation.'], fixed: [] },
  { version: '1.19.0', date: '2026-11-25', new: ['Installers for Mac (Apple Silicon and Intel), Windows and Linux.'], fixed: [] },
];

/** The versions that match a search and a kind ("all", "new" or "fixed"), each with only the lines that match. */
export function filterVersions(list, { query = '', kind = 'all' } = {}) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text) => words.every((w) => text.toLowerCase().includes(w));
  return list.map((v) => {
    const whole = !words.length || has(`${v.version} ${v.title || ''}`);
    const lines = (kindOf, items) => (kind === 'all' || kind === kindOf ? items.filter((x) => whole || has(x)) : []);
    return { ...v, new: lines('new', v.new), fixed: lines('fixed', v.fixed) };
  }).filter((v) => v.new.length || v.fixed.length);
}
