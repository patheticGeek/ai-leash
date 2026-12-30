# AI Leash on your phone

An Android app that tells you when an agent needs you and lets you answer from
the phone. It's a remote for the AI Leash on your computer, or on several:
agents, projects and history stay there.

**It's an early build.** To install it, open the
[download page](https://ai-leash.pgd.sh/download) with the phone, download the
`.apk` and open it. Android asks once to allow installing apps from
your browser. It needs a 64-bit ARM phone, as nearly all are, with Android 8.1 or
later.

At the end of its settings, as on the desktop, **Build** has the version, the
commit it was built from and the app id, and opens the source code and
the website. The version says **Update available** when there's
a newer one, with **Download latest** to download its `.apk` in your browser,
and **Latest** when it's the newest. Until the app has checked, it says neither.
A newer version installs over the old one and keeps your computers.

### Staying up to date

The app asks GitHub for its releases when it opens or comes back to the front:
the first time, after it's updated, and then at most once a day. Never in the
background. How far behind it is counts from when the first newer version came
out, not the newest:

| Behind | The app |
| --- | --- |
| 2 versions, or an update out for more than a week | a banner on the home screen, under the bar, with **Update** |
| an update out for more than 2 weeks | also asks once each time it opens, saying how many days are left; **Later** puts it off |
| an update out for more than 3 weeks | can't be used until it's updated: only **Download update** is left, also in place of the distraction killer's screen |

It remembers what it found, so it can't be dodged by going offline, but a check
more than a week old isn't trusted and shows nothing. Releases it saw once stay
counted after GitHub's list (the latest 50 of every app) no longer has them.
Notifications keep coming while it's blocked.

A build from source (`tauri android dev`, or `build --debug`) never asks
GitHub on its own and is never asked to update because of a release, only when a
computer needs it (see [Updating](#updating)). It shows a **Dev** badge next to
the settings button and the settings' title.

## Connecting

On the computer, turn on **Allow connections from other devices** and **Let
other devices find this computer** in **Settings > Connectivity**. On the phone,
tap the computer under **Found on your network**. The phone waits, and once you
press **Allow** on the computer it's connected.

If the computer isn't listed, enter the address it shows, port included. That's
also how to connect over Tailscale, which the list doesn't reach. Android 17
asks before the app may look around the network.

The list leaves out computers the phone already has: those are under its name at
the top (see below).

The computer only asks the first time, and again if you removed the phone there.
If nobody answers within 2 minutes, or
you press **Deny**, the phone says so and you can try again. If the computer's
address changes, the phone doesn't follow it by itself: add it again at the
new address, which replaces the old one. [Connectivity](./connectivity.md) has the
computer's side.

## Updating

The app and AI Leash on your computer don't have to be the same version. An
older one leaves out what it doesn't know. If an agent asks something your
phone's app is too old to show, the thread says **Answer on your computer**.

Each app says how new its side is when they connect, so the phone knows which one
is behind. It looks at this on every connection, whatever GitHub's releases say,
and in a build from source too:

| | The home screen |
| --- | --- |
| The computer has a newer AI Leash, and they still work together | a banner: *studio-laptop has a newer AI Leash*, with **Update** |
| The phone has the newer one, and they still work together | a line: *Update AI Leash on studio-laptop for everything this app can do* |
| The phone's is too old for the computer | in place of its threads: **Update AI Leash on your phone to connect to studio-laptop**, with **Download update** |
| The computer's is too old for the phone | in place of its threads: **Update AI Leash on studio-laptop** |

In the last two the phone stops trying to connect. Once you've updated, open the
app: it tries again by itself, or press **Try again**. Your other computers aren't
affected: they're under the name at the top. A computer you're only adding says
the same.

## Encryption

Once a computer has let the phone in, the phone knows it by its certificate, and
the connection is encrypted. If something else answers at its address, the phone
says **This isn't the … your phone knows**, sends it nothing and stops trying.
That's also what you see after AI Leash was set up anew on the computer. Then
[remove the computer](#settings-of-the-phone) in the phone's settings and add it again.

The first time, the phone can't tell your computer from another device that
pretends to be it. So add a computer on a network you trust, or over
Tailscale.

The connection is always encrypted, which takes a recent AI Leash on both sides.
If the computer's is older, the phone says **Update AI Leash on … to connect to
it**, and if the phone's is, it says to update the phone. A phone that was paired
before connections were always encrypted has to be allowed once more, under
**Requests** on the computer: what it said then, anyone on the network may have
heard.

## What it may do

Each computer decides what your phone may do there, under **Paired devices** in its
**Settings > Connectivity**: **Read**, as every phone starts, or **Read & write**.
[Connectivity](./connectivity.md#what-a-phone-can-do) has what each allows. It can't be
changed from the phone.

## Several computers

The phone stays connected to every computer you add, and shows the threads of
one. Its name at the top, with how the connection is under it, opens the list: a tick on
the one you're looking at, how each connection is, and how many of its threads wait for you. Tap one to
switch, or **Add a computer** for another. An installed and a development build
on the same computer count as two.

Notifications come from all of them and say which computer they're from.

[The settings](#settings-of-the-phone) have what's set for each computer, and remove one.

## What it does

- **Connects to your computers** over the same network or Tailscale,
  [encrypted](#encryption). Nothing goes through a server of ours. When the connection drops, it reconnects by
  itself: after a few seconds, then waiting twice as long each time, up to an
  hour. Opening the app or joining a network makes it try at once.
- **Lists your threads** as the computer's nav panel does (see
  [below](#the-list)), and how each one is: it waits for you, runs, finished,
  failed or reached its usage limit. A thread also counts as running while a
  sub-agent or background terminal of its does, though its own turn is over.
  **Idle** is one that hasn't run since AI Leash was
  started on the computer, or that you stopped.
- **Shows a thread** as it goes on, when you tap it
  ([below](#reading-a-thread)), and lets you
  [write in it](#writing-in-a-thread) with **Read & write**.
- **Starts threads** with **Read & write**, in any project the computer has
  ([below](#starting-a-thread)).
- **Shows what changed** in a thread's or a project's checkout, and lets you comment on
  it with **Read & write** ([below](#what-changed)).
- **Switches branches** and manages worktrees with **Read & write**
  ([below](#branches-and-worktrees)).
- **Renames, finishes and deletes threads** with **Read & write**, and opens side
  threads ([below](#what-you-can-do-to-a-thread)).
- **Notifies you** when an agent finishes, fails (with what went wrong), reaches
  its usage limit (with when that resets), or asks for permission or asks a
  question. Android's settings can silence each of these four kinds. To not have
  one sent at all, use **Send to phones** in the computer's **Settings >
  Connectivity**. Tapping one opens that thread.
- **Shows what the agent said** in the notification of a finished turn, also of
  one that's ready for review: its last reply in that turn, as plain text,
  in place of "Finished". Expand the notification to read more of it. Android
  cuts a notification's text at 1024 characters, so a longer one ends in "…".
  A turn that said nothing has just "Finished". A ` ```ui ` or ` ```html ` block
  is left out. This is with **Read** too.
- **On the lock screen** that text shows unless you turn off sensitive content
  there in Android's settings; then a finished turn's notification has only its
  title and "Finished", and **Reply** waits until you unlock. Android ships with
  sensitive content shown (AOSP's
  `def_lock_screen_allow_private_notifications`), but your phone's maker may not.
- **Takes a reply in the notification** of a finished turn, with **Read &
  write**: **Reply** sends what you write to the thread as your next message,
  without opening the app, and the notification then shows it under the agent's,
  as a chat. If it can't be sent, the notification says why, with what you
  wrote. A question's
  notification has no **Reply**: answer it in the app.
- **Looks like your computer.** With a Sanrio character picked in the
  computer's **Settings > Sanrio**, the phone takes it too: its palette (Hello
  Kitty's light), wording and bundled artwork, for whichever computer it's
  showing. It's the `character` of the computer's preferences. An image of your
  own stays on the computer. A computer from before themes, or with none
  picked, gives the stock look.
- **Stays connected in the background.** While it does, Android shows one silent
  notification: "Connected to 2 computers", or "Disconnected" with the time of
  the next try if that's a while off. It stays the same notification however
  long your computers are off. Its **Disconnect** button (**Stop trying** when
  none is connected) ends it all until you open the app again.

## The list

A thread has an icon for how it is, its title, and how long it has run or since when
it's been quiet. An amber icon needs you, a spinning one runs, a green one finished
and a red one failed. A screen reader says it in words.

**Your agents' limits** are at the bottom, over **Search** and **New thread**: for up to two agents,
how much of the main limit is used ("5h 62%"). It's amber when the agent says you're close, and red
at the limit, with when that resets. If another of its main limits is closer, you see that one. Tap
the row for every agent's limits, with when each agent said so. They're kept up to date while you
look at them.

**Waiting for you** is at the top, while there's anything in it: the threads that ask for
permission or have a question, from every project and whatever the filter says. They keep
their place in the lists below too.

Below are the sections, order and names of the computer's
[nav panel](./project-board.md#in-the-nav-panel). The filter button beside
**Projects** has the same choices:

- **Grouped by project**: one line per thread under its project, the latest
  first. Tap a project for its [board](#a-projects-board), and the chevron at its end to fold its
  threads. It has the icon of its folder, if there is one, or what its own thread waits for. Threads
  without a project are above, under **Threads**.
- **Flat list**: the projects, then every thread under **Threads**. Tap a project
  for its board. Each thread has a second line: its project, how many
  sub-agents and background terminals run under it, and at the end its branch.
- **Task threads**: mixed in, grouped at the top, or hidden.

The projects have the nav panel's names and order: the five you opened last are
listed, the rest under **More projects**. What you choose and fold is kept on
the phone, for all your computers, and doesn't change the computer's nav panel.

Threads you marked as done are at the bottom, folded into **Done** with how many
there are. Tap it for the latest five, and **Show all** for the rest, which load as you
scroll. Open one to read it or write in it, or hold it and tap **Mark as not done** to
have it back among the others.

At the bottom, **Search** finds a project's board, or a thread by its title, task number or
project, also one that's done or that the filter leaves out, and **New thread** starts one. The **+** beside a
project starts one there. Hold a thread for what you can [do to it](#what-you-can-do-to-a-thread).
Hold a project for the menu it has on the computer, with **Read & write**: what a tap doesn't open (**Open project thread**, or **Open board**),
**Mention in thread**, once
it has a thread of its own, and **Remove project**. That takes it out of AI Leash on the computer too,
and deletes its board and every thread in it, after you confirm. The files in its folder stay.

## Reading a thread

Tap a thread to read it. It looks as on the computer: your messages on the
right, each finished turn's work folded into one **Worked for** row, tables, code and
charts in the replies. Code that's too wide scrolls sideways. While a turn runs
you see it happen, and the view follows the end until you scroll up. As a long reply
comes in, only what it can still change is drawn again, on the computer too.

It opens at the end. What's before that loads as you scroll up. Without a
connection you keep what was loaded, and what you missed is there once it's back.

**Without a connection** you can also read the threads you've opened on the phone
before, after closing the app or restarting the phone too. The list is as it was
last told, and over a thread the notice that the computer can't be reached says
**Offline · last updated** and when, in place of why. A thread has what had been
loaded of it, without its attached images, and no turn shows as still running.
The copies are in the app's cache folder, with no limit of the app's own:
Android may clear them when space runs low. Removing a computer from the phone
removes its copies.

A **permission request** or **question** of the thread, or of one of its
sub-agents, is at the bottom until somebody answers it, here or on the computer.
You can scroll through the thread meanwhile.

An agent's **plan** is in its request, with the answers of the computer's Plan tab: **Approve**,
**Reject**, or **Reject with feedback**, where you write what should change and the agent revises
it. An AI Leash on the computer that's too old for feedback only gets the first two.

Under each reply are its time, its model, **Copy** and **⋮**, which has what else can be done with
it, how long it took, its **Turn cost**, and any permission denials and compactions. Under your own
messages **Copy** comes before the time. To copy a part of one, hold the text. With **Read &
write**, **Quote** at the foot of the transcript puts what you selected in the message box as a
quote, and **Side thread** puts it in the thread's newest side thread, or in a new one.

What the computer shows as banners over the message box, or as drawers on it, is a line above it
here, in the same order. Tap it for the rest:

- **Error**: why the last turn, or what you asked for, didn't work. **Dismiss** hides it. When the
  app's own agent stopped after as many steps as it may take, **Continue** has it go on.

- **Couldn't restore the agent session**: the agent no longer remembers the thread. With
  **Read & write**, **Start a new agent session** connects it afresh.
- **Earlier history not shared**: this agent can't resume a previous session, so it doesn't see
  what was said before it connected. **Dismiss** hides it until you open the thread again.
- **This model can't see images**: images are attached and the model picked can't look at
  them, so they go to it as file paths. The phone asks the computer once an image is attached.
- **1 sub-agent and 1 background terminal running**: the sub-agents that run, and those that
  stopped at a usage limit, each with the background terminals it started under it. Then come the
  thread's own. A sub-agent that's done, but left one running, says **Waiting**. Tap a sub-agent to
  open its thread. With **Read & write** each has **Stop sub-agent** or **Stop terminal**, or
  **Remove from the list** for one at its limit, and a tap on a terminal opens
  [what it printed](#actions-and-terminals).
- **2 of 5 done**: the agent's to-do list, with what it's on. It's there until all of it is done
  and the turn is over.

Under the thread's title is how it is and how many sub-agents and background terminals run under
it.
**Tools** in the top bar has those **sub-agents**, each with how long it has run, its model and effort, and its
worktree if that isn't the thread's own, and the **side
threads**. Tap one to read it the same way. A sub-agent's model is also in the transcript, where it
started and where it finished, and under its own thread's title. Once the agent has proposed a
plan, **Tools** has it under **Plan**, with whether it's approved, and so does **Open** on its line
in the transcript. A sub-agent's name in the transcript opens it too, and
so does the name of another thread in the list.

**Images** attached to a message, yours or the agent's, are thumbnails, as on the computer.
Tap one to see it large, pinch to zoom, and swipe to the others of that message. **Back**
closes it. They're read from the computer as you come to them and aren't kept on the phone.
Other attached files are only named: they stay on the computer. So are images from a
computer whose AI Leash is too old to send them.

Every phone that's allowed to connect can read threads, also one on
**Read**. It takes a recent AI Leash on the
computer; without one, the thread says what to update.

### Usage limits

When a turn stops at its agent's [usage limit](./threads.md#usage-limits), the thread
says so on a line above the message box. Tap it for when it resets and what you can do.
Usually the computer already has it
resume by itself then, also without the phone: it counts down, and with **Read & write**
**Don't resume** calls that off. If the computer asks each time instead, you can answer here:

- **Yes, resume automatically** has the turn go on once the limit resets.
- **No** leaves the turn as it is.

**Already reset** resumes it now, for a limit that was lifted early. Other threads that wait on
the same agent and were to resume go on too.

A sub-agent that stopped at one says when it resets, under **Tools** and in its own thread. Its
thread has it go on. If it doesn't have to, **Dismiss its usage limit** is under its **⋮**.

**How much is used** of the context, and of the agent's own limits as it last said, is
under **Context usage**, behind the button with the model's name. On **Read** it's under **Tools**, for each of the
computer's agents. Not every agent reports its limits.

## Writing in a thread

With **Read & write** the thread has the message box of the computer's
[thread](./threads.md) at the bottom. On **Read** it says where to change that
instead, and with an AI Leash on the computer that's too old for it, that you
should update it. A sub-agent has no message box: only its thread writes to it.
Mentions show in the box as [chips](./threads.md#mentions-in-the-message-box),
as on the computer, and typing `@` offers files, threads and
[terminals](./threads.md#mention-a-terminal-or-a-browser-tab).

- **Send** sends. **Enter** starts a new line, except while the list of `/` or `@`
  is open: there it picks the first one.
- The box starts with one line and grows as you write, up to six lines
  ([or as many as you pick](#settings-of-the-phone)) or 40% of what the
  keyboard leaves of the screen. After that its text scrolls.
- **While a turn runs**, **Stop** is where **Send** was, and **Queue** comes beside it once
  you've written something. What you queue goes once
  the turn has ended by itself, together as one message; a turn that fails holds it, as
  [on the computer](./threads.md#send-stop-and-queue-messages). A line above the box says how many
  wait. Tap it for the list, where the arrow sends one now, which ends the turn that runs,
  and the bin removes it. Tap one to edit it, or to send it **Earlier** or **Later**. It's
  the same queue as on the computer, and it goes on without the phone.
- **Next to the model's name** is how much the agent asks: its permission, or its own mode if it
  has those. Full access is in amber. Tap it to change it. Beside **Queue** there's only room for its
  icon.
- **Under the box** is where the thread works, as on the computer: its worktree on the left and
  its branch on the right. Tap the branch to [switch it](#branches-and-worktrees), or the worktree
  to [move the thread](./ui-shell.md#move-a-thread-to-another-worktree) to another, or to a new
  one. While the agent works the list says that it can't move yet. The project thread stays in
  the main checkout. On **Read**, or with a computer that's too old for it, the worktree is
  only shown.
- **The button with the model's name** has who answers, a row for each: model, effort, and
  permission. Tap one to change it. It also has how full the context is and how much
  is used of the agent's [limits](#usage-limits). What you pick also counts on
  the computer, for that thread. **Model** lists those of every agent that's set
  up there, with a search.
- **+** has **Take a photo**, attaches **Photos** or **Files on this phone**,
  or puts in an `@` to mention a file or thread. You see how far a file is on its way, and can send
  once it's there. The computer's own
  [limits](./threads.md#attach-images-and-files) hold: 64 MB for an image, 5 MB for a
  GIF, 50 MB for other files, and only the first 1 MB of text is kept. The phone adds
  none, and doesn't ask before it uses mobile data. If the connection is lost
  meanwhile, the file is sent again from the start once it's back.
- **Take a photo** opens the phone's camera app, so AI Leash needs no camera permission.
  The photo goes only to the computer: it isn't added to the phone's gallery.
- **`/`** lists the commands of the thread's agent, and `/clear`, `/model`, `/help` and
  `/compact`. **`!command`** runs a command in the thread's folder right away,
  without asking.
- **What you've typed** is the thread's [draft](./threads.md): it's in the
  computer's message box too, and what you typed there is here. Without a connection it
  stays on the phone, also when the app is closed, and the computer gets it later.
  If a message couldn't be sent, it's back in the box. If the connection was lost while
  it was being sent, the phone asks again once it's back. When it can't know
  whether the message arrived, it says so.

An agent that isn't running is started when you tap the box: only then does it say
which commands it has.

## A project's board

Tap a project for its [board](./project-board.md): the computer's, one
column at a time. To have that open the project thread instead, pick it in the phone's settings,
under **Tapping a project opens**. The board is then in the project's menu (hold it) and in the
project thread's **Tools**. The names at the top say how many tasks each has. Tap one, or
swipe sideways, for another column. The first time it opens on **In progress**, then on
the column you looked at last.

- **A card** has what the computer's has: the task's ID, size and priority, its title,
  then its epic and, while its thread works, for how long. When the thread waits for you,
  its button says for what. An ID that's a link opens the task's issue, or its pull request.
  In **Backlog**, **Todo** and **Review**, `30d` is how long nobody has touched it.
- **Tap a card** to open the task, or its thread button for its thread. With several threads
  the button has their number, and opens the task, which lists them.
- **Its ⋯** has what else can be done with it. **Move to** takes it to the end of another
  column. Into **Done** finishes it: that stops its thread and removes its worktree,
  and if work would be lost the phone asks first, as the computer does. **Drop** is for one
  nobody is going to do: it goes to **Done**, marked **Dropped**.
- **The button over the cards** says how they're sorted: in the board's own order, or by when
  they were made or last touched. The newest are first unless you pick another order, there for one
  board or in the settings for all (**Default board sort**).
- **Finish…**, in **Review**, finishes several at once. A task whose worktree has work that
  isn't anywhere else, or whose thread has something to clean up, says so, and isn't ticked.
- **Hold a card** and drag it to change the order in its column, while it's in **Manual order**.
- **Start** on a card asks who works on it first: the agent, model, effort, and
  permission, as they're set for the task. It stays on the board, as on the computer: turn on
  **Open its thread after starting** to see it work right away.
- **The line under the columns** says which epic's tasks you see. Tap it to pick another, to
  **Group by epic**, or for **Epics** and **Tidy up**. Grouped, the epics follow the board's sort too.
- **Epics** has those on the board, the parked and the finished ones, and how far each is. Tap
  one to see only its tasks, add one, finish those in review, **Park** or **Resume** it,
  rename, recolour or delete it. Deleting asks first, and its tasks stay.
- **Tidy up** goes through what waits in **Todo** and **Backlog**, a task at a time, longest
  untouched first: keep it, move it to the other column, drop it, or park its epic.
- **Done** has the tasks of the last 30 days, and **Load older** the rest.
- **A board too big for one message** is cut short: the columns still say how many tasks
  they have, and the foot of a cut one how many more are on your computer. The tasks that
  are worked on come first.

What you filter, sort, group and look at is kept on the phone, for each project, and
doesn't change the computer's board. What anyone does on the board, there or here,
shows on both at once.

**A task's own screen** has what the computer's task window has, in the same order: its title,
status, priority, size and epic, its description, its **Threads**, **Task thread** (who works on
it), **Checkout** (its worktree and branch), **ID and links** (what it's called, its issue and
its pull request) and **Details** (when it was made, started and finished). With **Read & write** you can change what's set for it, and it's saved as you do.
**Start** there starts it at once, with what's set for it, and you stay on the task, as on the
computer. **Start it right away** on a new task takes you back to the board. Once it has one,
you see how each of its threads is going, can stop it, and open it. Who
works on it is changed in the thread from then on.

**+** makes a new task, in the column you look at, or in **Todo** when that's
**Review** or **Done**. Only a title is needed. **Start it right away** starts it too.
What you've typed stays on the phone until you create it.

**Tools** has the **project thread**, to plan work and start tasks by talking to an agent,
the project's [branches and worktrees](#branches-and-worktrees), and the [diff](#what-changed),
the [files](#files) and the [Actions and terminals](#actions-and-terminals) of its main checkout.
**Mention in thread**, in a card's **⋯**, puts the task's thread in a message to it. When
the project thread waits for you, the board says so.

Every phone that's allowed to connect can look at the boards and tasks. On **Read** nothing on
them can be changed, and the board says where to give the phone **Read & write**. With an
AI Leash on the computer that's too old for it, the board says what to update. One that's only
too old to drop tasks, finish several or give them an ID and links has the rest of its board.
Whether tasks of a project without git may run side by side is set on the computer.

## What changed

**Diff**, under **Tools** in a thread, shows what changed in the thread's checkout, file by
file, as the computer's [Diff tab](./ui-shell.md#diff) does. A board has it too, for the
project's main checkout. **Tools** says how much changed before you open it.

- The line at the top says what's compared, **Uncommitted changes** or **Branch changes**, and
  with which branch.
  Tap it to change that. Your last choice is kept on the phone.
- Tap a file to open it in place, and again to close it. Its row stays at the top while
  you scroll through it. The button in the bar opens or closes all of them.
- Long lines scroll sideways, a file at a time. The line numbers stay, and hold a line to
  select its text.
- Binary files and those with very large changes are listed, but not shown.
- It's read again as files change, while you look at it. **Refresh** does it at any time.

**Comments** are the same ones as on the computer: what you leave on one shows on the
other. With **Read & write**:

- Tap a line's number to comment on it. For several lines, hold the number until it lights
  up, then drag, or use **Line above** and **Line below**. A removed line can have a comment
  too. Tap a comment to change or delete it.
- They're drafts until you send them. **Send review**, at the bottom, posts all of them as one
  message, with a note of yours if you like, and takes you to the thread. While a turn runs
  it's **Queue review**, and waits for that. The message is the
  [same as the computer's](./threads.md#send-a-code-review).
- A line above the thread's message box says how many there are. Tap it to send them from
  there, or to see one's lines. What's in the message box is the note, here and there.
- Comments on a project's main checkout go to its project thread, which is made with the first one.

If a comment can't be saved, its box stays open with what you wrote and says why. If someone
sent the comments on the computer a moment ago, nothing is sent twice.

On **Read** you can look at the changes and the comments, but not write any. With an AI Leash
on the computer that's too old for it, **Tools** says what to update.

## Files

**Files**, under **Tools** in a thread, has the files of the thread's checkout, to look at. A
board has those of the project's main checkout. They can't be changed from the phone.

- Folders open in place. Colours and letters say what git does on the computer's
  [Files tab](./ui-shell.md#files): **M** is modified, and what git ignores is grey.
- **Search files** finds files by any part of their path.
- Tap a file to open it. Code has its line numbers and scrolls sideways. Markdown and SVG
  open as a **Preview**, with **Source** beside it. Images and PDFs have buttons to zoom.
- A long file is shown a page at a time, up to 3,000 lines each, with the arrows at the
  bottom for the others. For an image or a PDF you see how much of it has arrived; leaving
  the file stops that.
- Other files that aren't text are listed, but not shown.
- **Back** leads to the folders as you left them.

**A file named in a thread** opens here too: tap a link to it, or a mention. If the link has
line numbers, the file opens at those lines and marks them. So does a link in a Markdown preview.
In a thread without a project they do nothing.

From an open file:

- **Show its diff** opens [what changed](#what-changed) in it, if something did.
- **Mention in thread** puts it in the thread's message box, and you stay where you are. In
  the list it's in the menu of a file or folder: hold it.
- Tap a line's number to comment on it. These are the same comments as those on a diff,
  and go the same way.

The last two need **Read & write**. Looking at files doesn't, except for those git ignores, such as
`.env`, build output and local settings: a phone on **Read** has them in the list, but they're
locked, and say to give the phone **Read & write**. The same goes for their lines in a diff
or a comment. In a project that doesn't use git nothing is ignored, so all of it opens.
With an AI Leash on the computer that's too old for this, **Tools** says what to update.

## Actions and terminals

**Actions** and **Terminals**, under **Tools** in a thread, are those of the thread's
checkout. A board has those of the project's main checkout.

**Actions** are the [Actions tab](./actions.md)'s: each with its dot, its name and command,
a play or stop button, and **⋯** with **Edit** and **Delete**. **Add action** is at the bottom.
Running one opens what it says, and tapping one opens what its current or last run said.

While any of the checkout's Actions runs, the **Tools** button is amber, and so is **Actions**
under it, with the running one's name. With several it's the one the
[computer's top bar shows](./actions.md#run-an-action), the one run last, or else the one
started last.

**Terminals** has **Yours**, the checkout's shells, whichever device opened them (the tabs
of the computer's terminals among them), and those **Started by the
agent**: its background terminals, with how long each has run, and **Stop terminal**.

What an Action or a terminal says is shown as it comes, under its command, and stays where you
scrolled to. Drag to look back, and tap the arrow at the bottom to follow the end again.
**Copy output** copies all of it that the phone has. It's only to look at: unlike on the computer,
nothing you type reaches the command. It also keeps the size it has on the computer, so long lines
wrap.

### A terminal of your own

**+** opens a shell on the computer, in the thread's checkout, and you type straight into it.
Over the keyboard is a row with the keys it lacks: **Esc**, **Tab**, **Ctrl**, **Alt**, the
arrows, **/ - | ~**, **Home**, **End**, **PgUp** and **PgDn**. It scrolls sideways. **Ctrl** and
**Alt** stay on for the next key only. Drag on the terminal to look back; in a full-screen
program such as `less` the drag presses the arrows.

The shell goes on when you leave the screen, until it's closed, its thread is deleted or AI
Leash on the computer quits. It's titled as a [terminal tab](./terminal.md#terminal-titles) is, and its
icon is amber while a program runs in it. **⋯** has **Rename terminal…**, **Use automatic
title**, **Copy output** and **Close terminal**, and **+** beside it opens another.

The shells are [the computer's and every device's](./terminal.md#terminals-on-your-other-devices):
one you open here can be opened there, a name is the same on both, and **Close terminal** ends
it on both. A screen showing a shell that's closed elsewhere goes back to the list. The shell
has the size of the device that typed in it or opened it last: while that's the computer, drag
sideways to see the rest of its width. After AI Leash on the computer restarts, opening one
starts a new shell below what the old one had printed. **Yours** needs an AI Leash on the
computer that lists its shells; with an older one there's no **+**.

A command that prints faster than the phone takes it in isn't sent whole: the phone stops
listening until it has caught up, and then shows the last of what was said, as much as the
computer keeps.

On **Read** you can see the Actions and what they printed, but not run, add or change them.
**Terminals** says to give the phone **Read & write**. With an AI Leash on the computer that's
too old for either, **Tools** says what to update.

## Branches and worktrees

**Tools** says what's checked out: **Branches** in a thread, for the thread's checkout, and
**Branches and worktrees** on a board, for the project. In a thread the line under the message
box leads there too. It does what the pickers under the
computer's [message box](./ui-shell.md#worktree-and-branch) do.

- Tap a **branch** to switch to it, or **New branch…** to make one off another and switch
  to that. When git refuses, for example because uncommitted changes would be overwritten,
  you see why, and nothing changed.
- A branch that's checked out in another worktree says where. It can't be switched to
  or deleted.
- A board also has the project's **worktrees**. Tap one to start a thread there, or make one
  with **New worktree…**, for a new branch or one that isn't checked out. To move a thread that
  has started, tap the worktree under its message box.
- The bin deletes a branch or a worktree, once you confirm. If git refuses because something would be
  lost, such as uncommitted changes or commits that aren't merged, it says so and
  you can **Force delete**. The main checkout, and the branch that's checked out, can't be deleted.

On **Read** you can look at all of it, but not change it. With an AI Leash on the computer
that's too old for this, **Tools** says what to update.

## Starting a thread

**New thread** opens on the message box: write what the agent should work on and
press **Send**. The rest is picked already, and each has a row or button to change it. Where it works is
under the box, and the permission in it, next to the model:

- **The project**: the one whose **+** you tapped, or else that of the thread you
  looked at last. The list has the projects the computer has, and **No project**. Add
  others on the computer.
- **Where it works**: the main checkout, **primary**, as at first on the computer. You can also
  pick a worktree there is, or **New worktree…**, for a new branch or one that isn't
  checked out. The button beside it picks a new worktree at once, on a new branch with a name of its
  own. A new worktree is made when you send, as on the computer, and the computer keeps the choice
  with what you've written, so it shows there too.
- **Its branch**, on the right: tap it to switch that checkout to another, or make a **New
  branch…**. With a new worktree picked, it shows the branch that one is made from, or checks out,
  and can't be tapped. **Branches and worktrees** in either
  list leads to [all of them](#branches-and-worktrees), to delete some. A project that doesn't use git has neither.
- **Who answers**: the agent, model, effort, and permission that a new thread in
  that project would have on the computer. What you pick here is for this thread.

Above the box is what the agent starts with, and a hint, as on the computer's
[new thread](./threads.md) screen. Attachments, `@`, `/` and `!command` work as in any thread.

Once it's there, the thread opens and you see it work. The computer lists it too, but
doesn't open it. If it can't start, the phone says why and keeps your message. If the
connection was lost meanwhile, send it again: it's never started twice.

What you've written is the draft of the project's next thread, as on the computer, and
is there too. What you've picked stays on the phone until you send it. On **Read**, or
with an AI Leash on the computer that's too old for it, the screen says what to change.

## What you can do to a thread

Hold a thread in the list, or tap **⋮** in its own top bar. With **Read & write** you
can:

- **Rename** it. A name you give stays: the agent no longer changes it.
- Open a **New side thread**, to ask something that doesn't get into the thread. It's
  under the thread's **Tools** from then on.
- **Change agent or model**, **Compact** it or **Clear history**. The last two wait
  for the turn that runs.
- **Mark as done**, which moves it to [**Done**](#the-list) at the bottom of the list. **Undo**
  takes that back for a few seconds, and **Mark as not done** at any time. A thread with a task
  finishes the task too, and one that has a [worktree of its
  own](./threads.md#marking-a-thread-as-done) removes that, so there's no **Undo**. If uncommitted
  changes or unmerged commits would be left behind, the phone asks first, as the computer does.
  A thread that works on other tasks too has you tick which of them are done with it.
  If its agent left something to [clean up](./threads.md#cleaning-up-after-a-thread), you're
  asked first: **Have the agent clean up**, or **Mark as done anyway**.
- **Cleanup…**, on a thread that has something to clean up, has the agent see to it.
- **Linked tasks…** has the tasks it works on: tick one of its board's to link it, and tap the
  button on a linked one to open it.
- **Mention in thread**, from the list: it's put in the message you were last at, in another
  thread or a new one, and that opens. If there's none, it's a new thread's.
- **Delete** it, for good, after you confirm. What runs in it is stopped. If its agent left
  something to clean up, you're told first, with **Have the agent clean up**.

A sub-agent can only be deleted, once it has finished, or have its
[usage limit](#usage-limits) dismissed: open it from **Tools** and tap
its **⋮**. A side thread has all but **New side thread** and **Mark as done**. A project's own
thread can't be renamed, finished or deleted, as on the computer.

It all counts on the computer at once. On **Read**, or with an AI Leash on the computer
that's too old for it, the menu says what to change.

## Settings of the phone

From the top:

- **Computer**: whose settings the page shows, how it's connected, and whether this phone has
  **Read** or **Read & write** there. It starts with the one Home shows. Tap it to pick another,
  which doesn't change Home, or to **Add a computer**. The bin on a computer's row removes it, once
  you confirm. That's only on the phone: to have the computer ask again, also remove the phone in its
  **Settings > Connectivity**. On **Read**, a line under it says where to change that.
- **What Android allows**: what's still missing, each with **Allow**, and nothing when it's all
  allowed. **Show all** lists the rest too:
  notifications, drawing over other apps (for the
  [distraction killer](#distraction-killer)), the local network and running while the phone sleeps.
- **On** that computer:
  - its own **Distraction killer** switch;
  - **What it sends here**: which events it tells phones about. That's chosen on the computer, under
    [**Send to phones**](./connectivity.md#settings), and it's only there while the computer has said;
  - **Limits on Home**: which of its agents have their limits on Home, two at most (the first two until
    you pick). It's kept for each computer. An agent is listed once it reports its limits, and only
    while the computer is connected;
  - [its own settings](#a-computers-own-settings): **Agents**, **Threads**, **External editor** and
    **Files**, while there's a connection to it.
- **On this phone**, whichever computer it shows: **Distraction killer** pauses it for all of them,
  **Limits on Home** has them there at all, **Show hints**, **Tapping a project opens** its board or
  its project thread, **Default board sort**, and **Max message box height**, 3 to 12 lines.
- **Build**: the version, and a newer one if there is, then the links.

How the threads and each board are
listed, and what a checkout is compared with, stay on the phone as you left them too.

### A computer's own settings

The pages of the computer's Settings that have something of its own, with the same names, groups
and options. Changes apply there at once. With **Read** you see them and change nothing. What
phones may connect and what they may do (**Connectivity**), and how each screen looks, aren't
here.

- **Agents**: every agent that's set up, grouped as on the computer, with **Default** on the one
  new threads start on, and why one can't answer or that it's turned off. **New threads** has the
  **Default agent** and the **Default model, effort and permission level** of each kind of thread.
  An agent's own page has **Make default** and the [connection
  check](./threads.md#choose-who-answers), which works with **Read** too. How an agent is set up
  stays with the computer: the phone can't add, edit, turn off or delete one, and never gets its
  launch command or address.
- **Threads**: **Usage limits**, whether a thread goes on by itself once its limit resets,
  and what happens to a [worktree you picked](./threads.md#marking-a-thread-as-done) once
  its thread is done.
- **External editor**: the command that opens a thread's folder in an editor on the computer.
- **Files**: the paths the computer doesn't watch for changes. They're saved when you leave the
  field or the page.

With an AI Leash on the computer that's too old for **Agents**, its row says what to update.

## Distraction killer

The distraction killer has permission requests and questions take over the whole
screen until you answer them or press **Not now**, which leaves them waiting. If
several wait, you go through them one by one, and each says which computer it's
from. Each computer has its own **Distraction killer** switch in
[the settings](#settings-of-the-phone), at first off; the others only notify you.

**Pause distraction killer** in the ongoing notification stops it for all of them
at once, and **Resume distraction killer** brings it back. You're still notified
meanwhile, and what waits by then doesn't take over any more. The button is there
once a computer uses the distraction killer. The **Distraction killer** switch under
**On this phone** in the settings is the same thing. Neither changes the computers' own
switches, but turning one of those on also ends the pause.

Android has to allow it first. When you turn it on and something is missing,
**Full-screen permission needed** asks for it: **Allow** opens Android's page, one
after another if both are missing, and the distraction killer goes on once you
come back with them allowed. **Cancel** leaves it off. Resuming from the
notification opens the app for this. The two permissions are:

- **Full-screen notifications** (Android 14 and later) turns the screen on when
  the phone is locked. Anyone holding the phone can then answer without
  unlocking it.
- **Display over other apps** opens it over the app you're using.

If you take one back later, the distraction killer stays on and does what Android
still allows: elsewhere you get a notification. **Draw over other apps** is then missing under
**What Android allows** in the settings, whichever of the two it is, and **Allow** there asks as above.
While the distraction killer is paused it opens Android's page itself, and the pause stays.

## The demo

**Try the demo** on the first screen connects to a made-up computer. The
buttons under **Demo** in the settings have it ask for permission, ask a question,
finish or fail a turn, reach the usage limit or lose the connection. They act after 8 seconds, so you can
lock the phone or open another app first. Its threads can be read, and the ones
that run go on while you look. You can write in them too: a made-up reply
comes, and files you attach stay on the phone. So does a thread you start. You can
rename, finish and delete its threads as well, and have one that reached the usage limit
resume. Two of its threads have changed files, to comment on, its projects have files to open and
branches and worktrees to change, and one has Actions to run. All of that lasts until you leave the
demo.

## Releases

`.github/workflows/build-android.yml` builds the APK (arm64 only) and publishes
it as `android-v<version>` when a push to master changes the phone app or
something it's built from. The version is `0.2.<run number>`, counted apart from
[the desktop app's](./ui-shell.md). Android compares the `versionCode`, which Tauri makes from
the version: `0.2.57` is 2057.

It's signed with the key in the repo's secrets (`ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`; the PKCS12 keystore's one
password unlocks the key too), and
the workflow checks the certificate before anything is published. **That key
can't be replaced**: Android updates an app only to one signed with the same key.

An APK can also be built for a pull request, with the **Android** box in its
comment. It has the release key, but its version is `0.2.0`, so Android refuses to
install it over a released one. Uninstall the one on the phone first; its
computers then have to be added again.

A debug build (`android:apk`, `tauri android dev`) is an app of its own,
`dev.patheticgeek.aileash.dev`, named **AI Leash (dev)**. It installs next to the
released one, with its own computers and settings.

## How it works

A foreground service (`LinkService`, in the app's own `host-link` Tauri plugin)
holds the connections (`Links`, a `Link` per computer), so they don't depend on
a screen being open. The messages are JSON over a WebSocket, typed in `packages/core/src/remote/`:

| From | Message | What it's for |
|---|---|---|
| phone | `hello` | opens: the versions and features it knows, the phone, its token; `pair` when its user just picked this computer |
| computer | `pair_pending` | a new phone: the computer's user is being asked |
| computer | `welcome` | accepted, with the versions and features the computer knows; hands out the token when the user just allowed the phone |
| computer | `access` | the computer's user changed what the phone may do |
| computer | `refused` | declined, nobody answered, asked too often, not paired, or one of the apps is too old (`phone_too_old`, `desktop_too_old`); the phone waits for its user |
| computer | `snapshot` | every project, thread and waiting prompt, after each connect and when prompts are switched on or off |
| computer | `projects` | another set of projects, or one was opened |
| computer | `thread`, `thread_removed` | a thread changed |
| computer | `prompt`, `prompt_resolved` | a permission request or question came or went |
| computer | `turn_finished` | a turn completed (with the agent's last `reply` in it, as plain text), failed (`error`) or reached the usage limit (`resetsAt`) |
| phone | `answer_permission`, `answer_elicitation` | your answer |

These are what the notifications are made of, so the service reads them itself.
What a screen shows and does goes over the same WebSocket by the **host API**, the
one the computer's own window uses (`crates/protocol/src/registry.rs`):

| From | Message | What it's for |
|---|---|---|
| phone | `request` | asks for something (`method`, `params`), under an `id` of its own |
| computer | `response` | the `result` for that `id`, or an `error` with a `code` and a `message` |
| phone | `subscribe`, `unsubscribe` | follows a `topic` under an `id`, until it ends that |
| computer | `event` | how it is now (`state`), what happened since (`events`), or why nothing more comes (`error`) |

- **`welcome` has `methods` and `topics`**: the names of all this computer has for
  phones. An older one lacks some and a newer one has more, so a screen asks by name
  whether it's there.
- **`access` is `{level}`**, `read` or `read_write`: in `welcome`, and in a message of
  its own when the computer's user changes it. A screen shows only what's possible with
  it (`RemoteState.access`). From a computer that doesn't say, or with a level the app
  doesn't know, it's `read`. The computer doesn't rely on any of this: it checks each
  request, and answers `not_allowed`. When its user takes something back, the topics it
  covered end with that.
- **The service passes `response` and `event` on to the page unread.** With no screen
  open there's nobody to follow anything.
- **A reply from a notification is a `threads.send` of the service's own**
  (`Replies.kt`), the one request it asks and reads the `response` to. Without a
  connection it tries to connect, and gives up after a minute, as the page does.
  One that got no answer is asked again under the same `id`.
- **A phone can ask again.** After a lost connection it can't tell whether its request
  got through. It sends the same `id` again, and hears what came of the first one. The
  computer remembers what changed something for 5 minutes after it's done. What was
  asked for is always done to its end, whether or not the phone is still there.
  The page waits a minute for the connection to come back, and doesn't ask again
  more than 4 minutes after it first did. Then it says that there's no answer.
- **The page follows only what's looked at** (`hostTransport.ts`): nothing while it's
  hidden. When it's shown again, and on each new connection, a topic starts over.
- **What a topic tells is handed to the screens once a frame,** so a reply that comes
  faster than the phone draws doesn't have it draw more often than that.
- **The list and the threads are the computer's topics**: `threads` and `projects`, then
  `thread` for the open one, `sub_agents` for those it started and `background_terminals` for what
  runs under it. Until the computer
  has told them, and from one that's too old to, the list is what `snapshot` and
  `thread` say (`pushedLists` in core makes the same shapes of it).
- **A project's icon is `projects.icon`** (`useProjectIcons.ts`), and `projects.remove` takes
  it out, with every thread in it (`useProjectActions.ts`). Search finds a board by the topic
  `boards`.
- **The settings' "What it sends here" is `sends` of the topic `preferences`,** which a phone can
  only read.
- **A board is the topic `board`**, followed while it or one of its tasks is looked at,
  and everything done on it is a `board.*` method. A card leaves out the description and
  what's set for the task: `board.task` has those, read again as the board changes.
  A card that's moved is shown in its new place at once, and goes back if the computer
  says no (`moveTask` in `packages/client`, the window's own too). Who would work on a
  task is the topic `composer`, asked for a task: the computer works it out, as a phone
  can't read the settings it comes from. A new task that isn't created yet is kept on
  the phone (`newTaskDraft.ts`).
- **A checkout's Actions are the topic `actions`**, and everything done to one is an
  `actions.*` method. What one of them or a background terminal says is the topic `terminal`,
  followed only while it's on screen (`showRun` in `@ai-leash/client/terminals`, the window's
  own too), in an xterm.js the app fills `OutputScreen` with.
- **A shell is `terminals.*` and the same topic** (`openShell`): `terminals.start` with an id
  the phone made, when the computer has nothing under it, then typing and sizing. Which shells
  there are is the topic `terminals {checkout}`, and `terminals.set_name` names one.
- **Flow control is the phone's** (`followTerminal`): with more than 100,000 bytes not taken in
  by xterm it unsubscribes, and below 10,000 it subscribes again, which brings the last of the
  output from where it was. The marks are
  [xterm.js's](https://xtermjs.org/docs/guides/flowcontrol/).
- **What changed in a checkout is `review.files` and `review.file`,** read again as the topic
  `checkout` says that something may be different. The list and a file's lines come a page
  at a time, which `packages/client` puts together (`review/`, the window's too). Comments
  are the topic `review_comments` and `review.add_comment`, `edit_comment` and
  `delete_comments`; `threads.send` with `commentIds` sends them, and the computer writes
  the message. A comment too long for the phone comes cut (`isCut`), and can't be edited
  there. `Diff.tsx` is the screen's container, with `useDiff.ts` and `useReview.ts`, the
  message box's too.
- **A checkout's files are `files.list`, `files.search`, `files.changes`, `files.text` and
  `files.bytes`,** read again as the topic `checkout` says. A folder and the changes come a
  page at a time (`files/` in `packages/client`, the window's too), a text a page of lines,
  and an image or a PDF in pieces, which aren't sent again while the file stays as it was.
  A file git ignores is refused to a phone that may only read. `Files.tsx` and `File.tsx`
  are the screens' containers, with `useFiles.ts` and `useFile.ts`; `FileLinks.tsx` opens a
  link or a mention in a thread.
- **An attached image is `attachments.bytes`,** by the attachment's id, in pieces. Only
  images are served: the computer's copy of any other attached file stays there.
  `useImages.ts` reads one as its thumbnail shows and lets go of them with the thread.
- **Branches and worktrees are `git.branches`, `git.worktrees`, `git.switch`,
  `git.create_worktree`, `git.delete_worktree` and `git.delete_branch`,** read again as the
  topic `checkout` says. Deleting is forced only after git refused (`failed`, with its
  words). `Git.tsx` is the screen's container, with `useGit.ts`. A started thread moves by
  `threads.switch_worktree` (`useThreadWorktrees.ts`).
- **Answers go by `prompts.answer_permission` and `prompts.answer_question`**, or by the
  messages above to a computer without those. An error `not_found` means that somebody
  answered already, perhaps this phone a moment ago: it says nothing then. What waits
  is always what `prompt` told, so **Send to phones** counts here too.
- **A slow phone only slows itself.** Each topic has a queue of its own on the
  computer, and nothing more is sent before the last of it is written. What waits
  is joined, and a topic that falls far behind starts over with its state.
- **What's read offline is kept by the page** (`link/kept.ts`), as JSON through the plugin
  (`read_kept`, `write_kept`, `KeptCopies.kt`): the lists when they change, and a thread
  when it's first told, when it's left, when the connection is lost and when the app is
  put away. A sub-agent's thread is kept too, but is only reachable while the app still
  has its thread's list of them.
- **A photo is taken by the phone's camera app** (`takePhoto` in `HostLinkPlugin.kt`), into
  the app's cache (`Photos.kt`). The page reads it from there, in pieces, and has it
  removed. From then on it's a file like any other (`uploads.*`). In a browser, the demo
  opens the file picker instead.

**Encryption.** The WebSocket is `wss://`, with a certificate the computer made
itself. Its SHA-256 is all the phone looks at (`CertificatePin.kt`), and keeps from
the first `welcome` over it (`Computer.certificate`):

| The phone | It connects |
|---|---|
| knows the computer's certificate | to that certificate only |
| doesn't, as for a new computer or one paired before there was encryption | to any certificate, which it then keeps |

A computer whose certificate the phone doesn't know, and that hangs up on being
asked to encrypt, is asked once more unencrypted, only to see why: if it opens
the WebSocket without the header `X-AI-Leash-TLS`, its app can't encrypt, and the
phone says to update it. With the header, something kept the encrypted connection
from working, and it tries again later as usual. Nothing is said over an
unencrypted connection.

A phone paired before there was encryption asks again, as a new one would
(`Computer.isFromBeforeEncryption`): the computer forgot that pairing, and the
phone doesn't say its old token. If you deny it, it drops the token and doesn't
ask again by itself.

**With a computer off**, the phone waits with no connection open and nothing
kept awake. `Backoff.kt` has the times (4 seconds, doubling up to an hour, each up to
20% shorter), and `RetryClock.kt` an inexact alarm for the next try, which also comes
in Doze, though Android may let it come late. The service stays up meanwhile: it costs
nothing while the phone sleeps, and Android wouldn't let an alarm start it
again from the background. An app opened or a network joined starts the times over.

**Versions.** Both apps say in `hello` and `welcome` which versions of these
messages they speak (`protocol`, the newest, and `minProtocol`), their app's
version, and the optional parts they know (`features`):

| Feature | What it covers |
|---|---|
| `projects` | the projects and their boards' threads |
| `thread_counts` | sub-agents and background terminals under a thread |
| `send_to_phones` | `waitingFor`, for a thread whose prompts are kept from phones |

They use the highest version both speak, and the computer sends only the parts
the phone listed. The host API needs none of this: it goes by name. `Link.kt` gives the page the
newest version of each (`ComputerLink.protocols`), and `olderApp` in core says which app is behind;
with none in common there's `outdated` instead, from `refused` or the `welcome` itself. The distraction killer isn't one of them: it's all on the phone.
Each side ignores fields and messages it doesn't know. The rules for changing
a message:

- Only add. A field is never renamed, removed or retyped, and never means
  something else later.
- A new field is optional and has a default. A new value, such as a thread
  state, has something that older apps show instead.
- What the other side has to act on goes behind a feature.
- The version number goes up only for a change that breaks older apps, and the two
  versions before it keep working.

`crates/protocol/AGENTS.md` has them in full, with the example messages that
the tests of both apps read.

The rules of the list are the nav panel's own code (`navLists` and
`threadWork` in `packages/core/src/workspace/`), run on the phone.

The computer leaves out what its user switched off. A thread whose prompts are
kept from the phone has `waitingFor`, so the list can still say it waits. The
computer's side is in [Connectivity](./connectivity.md).

**Found on your network** is Android's own service discovery (`Discovery.kt`)
looking for `_ai-leash._tcp`, only while that screen is open. It's a list to
pick from: the phone never connects, or sends its token, to a computer because
of its name. Computers it already has are left out by the id they announce, not
by name or address.

Each computer has its own token on the phone, and hears its own id of the phone
(`DeviceId.kt`), made from a random secret that never leaves it. A computer that
still knows that id lets the phone in without asking. A computer also has an id that
stays the same (`RemoteHost.id`), so adding one the phone already has at another
address moves it instead of listing it twice.

### Not done yet

- **Adding a project.**
