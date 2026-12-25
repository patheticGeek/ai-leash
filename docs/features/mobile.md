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

It takes a recent AI Leash on both sides. If either is older, they connect as they
used to: unencrypted, unless Tailscale does it. Once both are updated, the phone
switches over by itself, without asking on the computer, and never goes back.

## What it may do

Each computer decides what your phone may do there, under **Paired devices** in its
**Settings > Connectivity**: **Read**, as every phone starts, or **Read & write**.
[Connectivity](./connectivity.md#what-a-phone-can-do) has what each allows. It can't be changed from the phone.

## Several computers

The phone stays connected to every computer you add, and shows the threads of
one. Its name at the top, with how the connection is under it, opens the list: a tick on
the one you're looking at, how each connection is, and how many of its threads wait for you. Tap one to
switch, or **Add a computer** for another. An installed and a development build
on the same computer count as two.

Notifications come from all of them and say which computer they're from.
Tapping one opens the app on that computer.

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
  Connectivity**.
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
the row for every agent's limits, with when each agent said so. The phone asks for them when you open the list, when it has a
connection again and when a turn ends.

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

Threads you marked as done are at the bottom, folded into **Done** with how many
there are. Tap it for the latest five, and **Show all** for the rest, which load as you
scroll. Open one to read it or write in it, or hold it and tap **Mark as not done** to
have it back among the others. The phone asks the computer for them when you look, so it
takes a connection. An AI Leash on the computer that's too old for this has no **Done** here.

The projects have the nav panel's names and order: the five you opened last are
listed, the rest under **More projects**. What you choose and fold is kept on
the phone, for all your computers, and doesn't change the computer's nav panel.

At the bottom, **Search** finds a project's board, or a thread by its title, task number or
project, also one that's done or that the filter leaves out, and **New thread** starts one. The **+** beside a
project starts one there.

Hold a thread for what you can [do to it](#what-you-can-do-to-a-thread). Hold a project
for the menu it has on the computer, with **Read & write**: **Mention in thread**, once it has a thread
of its own, and **Remove project**. That takes it out of AI Leash on the computer too, and deletes
its board and every thread in it, after you confirm. The files in its folder stay.

## Reading a thread

Tap a thread to read it. It looks as on the computer: your messages on the
right, each finished turn's work folded into one **Worked for** row, tables, code and
charts in the replies. Code that's too wide scrolls sideways. While a turn runs
you see it happen, and the view follows the end until you scroll up.

It opens at the end. What's before that loads as you scroll up. Without a
connection you keep what was loaded, and what you missed is there once it's back.

A **permission request** or **question** of the thread, or of one of its
sub-agents, is at the bottom until somebody answers it, here or on the computer.
You can scroll through the thread meanwhile.

An agent's **plan** is in its request, with the answers of the computer's Plan tab: **Approve**,
**Reject**, or **Reject with feedback**, where you write what should change and the agent revises
it. An AI Leash on the computer that's too old for feedback only gets the first two.

Under each reply are its time, its model, **Copy** and **⋮**, which has what else can be
done with it, how long it took and its **Turn cost**. Under your own messages **Copy** comes
before the time. To copy a part of one, hold the text. With **Read & write**, **Quote** at the foot
of the transcript puts what you selected in the message box as a quote, and **Side thread** puts it
in the thread's newest side thread, or in a new one.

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
  **Remove from the list** for one at its limit. What a terminal printed is only on the computer.
- **2 of 5 done**: the agent's to-do list, with what it's on. It's there until all of it is done
  and the turn is over.

Under the thread's title is how it is and how many sub-agents and background terminals run under
it.
**Tools** in the top bar has those **sub-agents**, each with its model and effort, and the **side
threads**. Tap one to read it the same way. A sub-agent's model is also in the transcript, where it
started and where it finished, and under its own thread's title. Once the agent has proposed a
plan, **Tools** has it under **Plan**, with whether it's approved, and so does **Open** on its line
in the transcript. A sub-agent's name in the transcript opens it too, and
so does the name of another thread in the list.

Images and files in a thread are only named: they stay on the computer. A very long message or tool output is cut short, and says
so.

Every phone that's allowed to connect can read threads, also one on
**Read**. It takes an encrypted connection and a recent AI Leash on the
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

- **Send** sends. **Enter** starts a new line, except while the list of `/` or `@`
  is open: there it picks the first one.
- The box starts with one line and grows as you write, up to six lines
  ([or as many as you pick](#settings-of-the-phone)) or 40% of what the
  keyboard leaves of the screen. After that its text scrolls.
- **While a turn runs**, **Stop** is where **Send** was, and **Queue** comes beside it once
  you've written something. What you queue goes once
  the turn has ended by itself, one message per turn. A line above the box says how many
  wait. Tap it for the list, where the arrow sends one now, which ends the turn that runs,
  and the bin removes it. Tap one to edit it, or to send it **Earlier** or **Later**. It's
  the same queue as on the computer, and it goes on without the phone.
- **Next to the model's name** is how much the agent asks: its permission, or its own mode if it
  has those. Full access is in amber. Tap it to change it. Beside **Queue** there's only room for its
  icon.
- **Under the box** is where the thread works, as on the computer: its worktree on the left and
  its branch on the right. Tap the branch to [switch it](#branches-and-worktrees). A thread
  stays in its worktree; for a new thread, either opens where you pick them. On **Read** it
  only says where.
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
  none, and doesn't ask before it uses mobile data.
- **Take a photo** opens the phone's camera app, so AI Leash needs no camera permission.
  The photo goes only to the computer: it isn't added to the phone's gallery.
- **`/`** lists the commands of the thread's agent, and `/clear`, `/model`, `/help` and
  `/compact`. **`!command`** runs a command in the thread's folder right away,
  without asking.
- **What you've typed** stays there until you send it, also when the app is closed. It's the
  same on the computer and on your other phones, so you can begin a message on one and finish it on
  another; the one written last stays ([Drafts](./threads.md#drafts)). Without a connection, or
  with an AI Leash on the computer that's too old for it, it waits on the phone. If a message couldn't be
  sent, it's back in the box. If the connection was lost while it was being sent, the
  phone can't know whether it arrived, and says so.

An agent that isn't running is started when you tap the box, as on the computer: only then
does it say which commands it has.

## What you can do to a thread

Hold a thread in the list, or tap **⋮** in its own top bar. With **Read & write** you
can:

- **Mark as done**, which moves it to [**Done**](#the-list) at the bottom of the list. **Undo**
  takes that back for a few seconds, and **Mark as not done** at any time. A thread with a task
  finishes the task too, and removes its worktree, so there's no **Undo**. If uncommitted
  changes or unmerged commits would be left behind, the phone asks first, as the computer does.
- **Mention in thread**, from the list: it's put in the message you were last at, in another
  thread or a new one, and that opens. If there's none, it's a new thread's.
- **Rename** it. A name you give stays: the agent no longer changes it.
- Open a **New side thread**, to ask something that doesn't get into the thread. It
  isn't listed under **Tools** until you've written in it. It has no tab on the
  computer.
- **Change agent or model**, **Compact** it or **Clear history**. The last two wait
  for the turn that runs.
- **Delete** it, for good, after you confirm. What runs in it is stopped.

A sub-agent can only be deleted, once it has finished, or have its
[usage limit](#usage-limits) dismissed: open it from **Tools** and tap
its **⋮**. A side thread has all but **New side thread** and **Mark as done**. A project's own
thread can't be renamed, finished or deleted, as on the computer.

It all counts on the computer at once. On **Read**, or with an AI Leash on the computer
that's too old for it, the menu says what to change.

## A project's board

Tap a project for its [board](./project-board.md): the computer's, one
column at a time. The names at the top say how many tasks each has. Tap one, or
swipe sideways, for another column. The first time it opens on **In progress**, then on
the column you looked at last.

- **A card** has what the computer's has: the task's number, size and priority, its title,
  then its epic and, while its thread works, for how long. When the thread waits for you,
  its button says for what.
- **Tap a card** to open the task, or its thread button for its thread.
- **Its ⋯** has what else can be done with it. **Move to** takes it to the end of another
  column. Into **Done** finishes it: that stops its thread and removes its worktree,
  and if work would be lost the phone asks first, as the computer does.
- **Hold a card** and drag it to change the order in its column.
- **Start** on a card asks who works on it first: the agent, model, effort, and
  permission, as they're set for the task. It stays on the board, as on the computer: turn on
  **Open its thread after starting** to see it work right away.
- **The line under the columns** says which epic's tasks you see. Tap it to pick another, to
  **Group by epic**, or for **Epics**, to add, rename, recolour, archive or delete them.
  Deleting one asks first, and its tasks stay.
- **Done** has the tasks of the last 30 days, and **Load older** the rest.

What you filter, group and look at is kept on the phone, for each project, and
doesn't change the computer's board. What anyone does on the board, there or here,
shows on both at once.

**A task's own screen** has what the computer's task window has, in the same order: its title,
status, priority, size and epic, its description, **Its thread**, **Task thread** (who works on
it), **Checkout** (its worktree and branch) and **Details** (when it was made, started and
finished). With **Read & write** you can change what's set for it, and it's saved as you do.
**Start** there starts it at once, with what's set for it, and you stay on the task, as on the
computer. **Start it right away** on a new task takes you back to the board. Once it has one,
you see how that's going and what its agent said last, and when, can stop it, and open it. Who
works on it is changed in the thread from then on.

**+** makes a new task, in the column you look at, or in **Todo** when that's
**Review** or **Done**. Only a title is needed. **Start it right away** starts it too.
What you've typed stays on the phone until you create it.

**Tools** has the **project thread**, to plan work and start tasks by talking to an agent,
the project's [branches and worktrees](#branches-and-worktrees), and the [diff](#what-changed)
and the [files](#files) of its main checkout.
**Mention in thread**, in a card's **⋯**, puts the task's thread in a message to it. When
the project thread waits for you, the board says so.

Every phone that's allowed to connect can look at the boards and tasks. On **Read** nothing on
them can be changed, and the board says where to give the phone **Read & write**. With an
AI Leash on the computer that's too old for it, the board says what to update.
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
- It's read again when you open it, when the thread's turn ends and when the phone
  reconnects. **Refresh** does it at any other time.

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
  with **New worktree…**, for a new branch or one that isn't checked out. A thread stays in the
  checkout it was started in.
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
  own. A new worktree is made when you send.
- **Its branch**, on the right: tap it to switch that checkout to another, or make a **New
  branch…**. For a new worktree it's where you name its branch. **Branches and worktrees** in either
  list leads to [all of them](#branches-and-worktrees), to delete some. A project that doesn't use git has neither.
- **Who answers**: the agent, model, effort, and permission that a new thread in
  that project would have on the computer. What you pick here is for this thread.

Above the box is what the agent starts with, and a hint, as on the computer's
[new thread](./threads.md) screen. Attachments, `@`, `/` and `!command` work as in any thread.

Once it's there, the thread opens and you see it work. The computer lists it too, but
doesn't open it. If it can't start, the phone says why and keeps your message. If the
connection was lost meanwhile, send it again: it's never started twice.

What you've written stays until you send it, for each project and shared with the
computer as in [any thread](#writing-in-a-thread). Pick another project and it goes along, unless
something is written there already. What you've picked stays on the phone, one new thread per
computer. On **Read**, or with an AI Leash on the computer that's too old for it,
the screen says what to change.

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
    while the computer is connected.
- **On this phone**, whichever computer it shows: **Distraction killer** pauses it for all of them,
  **Limits on Home** has them there at all, **Show hints**, and **Max message box height**, 3 to
  12 lines.
- **Build**: the version, and a newer one if there is, then the links.

How the threads and each board are
listed, and what a checkout is compared with, stay on the phone as you left them too.

What a computer's new threads start with, and the rest of
[its preferences](./ui-shell.md#where-preferences-are-kept), you change on the computer for now: the phone
app can already ask for them, but has no screen for it.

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
resume. Two of its threads have changed files, to comment on, and its projects have files to open and
branches and worktrees to change. All of that lasts until you leave the demo.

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
install it over a released one, and a build from `apps/mobile` with
`android:apk` has another key altogether. Uninstall the one on the phone first; its
computers then have to be added again.

## How it works

A foreground service (`LinkService`, in the app's own `host-link` Tauri plugin)
holds the connections (`Links`, a `Link` per computer), so they don't depend on
a screen being open. The messages are JSON over a WebSocket, typed in `packages/core/src/remote/`:

| From | Message | What it's for |
|---|---|---|
| phone | `hello` | opens: the versions and features it knows, the phone, its token; `pair` when its user just picked this computer |
| computer | `pair_pending` | a new phone: the computer's user is being asked |
| computer | `welcome` | accepted, with the versions and features the computer knows, and what the phone may do (`access`); hands out the token when the user just allowed the phone |
| computer | `access` | the computer's user changed what the phone may do |
| computer | `refused` | declined, nobody answered, asked too often, not paired, or one of the apps is too old (`phone_too_old`, `desktop_too_old`); the phone waits for its user |
| computer | `snapshot` | every project, thread that isn't done and waiting prompt, and how many threads are done (`done`), after each connect and when prompts are switched on or off |
| computer | `projects` | another set of projects, or one was opened; each with its `iconPath` and `threadCount` |
| computer | `thread`, `thread_removed` | a thread changed, or the `branch` its checkout is on |
| computer | `done_threads` | the done threads changed: how many there are now |
| computer | `prompt`, `prompt_resolved` | a permission request or question came or went |
| computer | `turn_finished` | a turn completed, failed (`error`) or reached the usage limit (`resetsAt`) |
| phone | `answer_permission`, `answer_elicitation` | your answer; with a rejected plan the `feedback` on it |
| phone | `request` | asks for something: `id`, `method`, `params` |
| computer | `response` | the answer to the request with that `id`: a `result`, or an `error` with a `code` and a `message` |
| phone | `subscribe`, `unsubscribe` | follows a `topic`, or no longer |
| computer | `event` | something happened on a topic the phone follows: its `payload` |
| computer | `unsubscribed` | the phone can't follow that topic, or missed some of it and has to start over: `error`, as in `response` |

**Requests and topics** are for what a screen needs beyond the list.
`packages/core/src/remote/rpc.ts` has them all:

| Feature | Method or topic | What it gives |
|---|---|---|
| `threads` | `threads.get` `{threadId}` | `{thread}`: a thread as the list has it, or one that's done |
| `threads` | `threads.history` `{threadId, before?, limit?}` | `{items, before?}`: the last page of what's saved of any thread, or the one before an earlier page's `before` |
| `threads` | `threads.status` `{threadId}` | `{usage?, rateLimit?}`: how full its context is, and the usage limit it waits on |
| `threads` | `threads.related` `{threadId}` | `{subAgents, sideThreads, terminals}`: the threads that belong to it, and the background terminals that run under it, each with the `threadId` that started it |
| `threads` | `threads.done` `{before?, limit?, query?, withoutTasks?}` | `{threads, before?}`: the latest done threads, or those below an earlier page |
| `compose` | `compose.send` `{threadId, text, attachments?}` | sends it, or queues it while a turn runs |
| `compose` | `compose.stop`, `.retry`, `.clear`, `.compact` `{threadId}`, `.run_command` `{threadId, command}` | what the desktop's buttons, `/` commands and `!command` do |
| `compose` | `compose.queue` `{threadId}` | `{messages}`: what waits, next to go first |
| `compose` | `compose.queue_edit` `{threadId, messageId, text}`, `.queue_move` `{…, index}`, `.queue_remove`, `.queue_send_now` | changes it; `not_found` for one that was sent meanwhile |
| `compose` | `compose.options` `{threadId, isWriting?}` | who answers, and which efforts, modes, permission and commands there are; `isWriting` starts the agent |
| `compose` | `compose.models` `{threadId}` | `{agents}`: every agent, with its models |
| `compose` | `compose.pick` `{threadId, agent?, model?, effort?, mode?, permission?}` | picks those, and gives the options there are then |
| `compose` | `compose.files` `{threadId, query}`, `compose.threads` `{threadId}` | what `@` can mention |
| `compose` | `compose.upload_start` `{name, size}`, `.upload_piece` `{uploadId, offset, data}`, `.upload_finish` `{uploadId}`, `.upload_discard` `{id}` | a file for a message |
| `compose` | `compose.new_session` `{threadId}` | its agent starts a session anew, after `session_lost`; the notice goes from every screen |
| `compose` | `compose.sees_images` `{threadId}` | `{seesImages?}`: whether the model picked can see images; left out when its provider doesn't say, or for an agent of its own (`refusesImages`) |
| `compose` | topic `compose:<id>` | `queue` with what waits now, `options_changed` |
| `new_thread` | `new_thread.projects` | `{projects}`: those a thread can be for, with their folders |
| `new_thread` | `new_thread.options` `{projectId?, agent?, model?, effort?, mode?, permission?}` | who would answer, as `compose.options` has it; what isn't picked is the computer's default |
| `new_thread` | `new_thread.models` | `{agents}`: every agent, with its models |
| `new_thread` | `new_thread.checkouts` `{projectId}` | `{main?, worktrees, branches}`: where it can work; no `main` without git |
| `new_thread` | `new_thread.starts_with` `{projectId?, worktree?}` | what the agent is given before the first message |
| `new_thread` | `new_thread.files` `{projectId?, worktree?, query}`, `new_thread.threads` `{projectId?}` | what `@` can mention |
| `new_thread` | `new_thread.start` `{threadId, projectId?, worktree?, newWorktree?, agent?, model?, effort?, mode?, permission?, text?, attachments?, command?}` | `{threadId}`: creates the thread and sends its first message |
| `thread_actions` | `thread_actions.rename` `{threadId, title}` | names a thread or side thread |
| `thread_actions` | `thread_actions.set_done` `{threadId, isDone, confirmedTaskId?}` | marks it as done or not; `{needsConfirmation}` when that would lose work, and nothing has changed |
| `thread_actions` | `thread_actions.delete` `{threadId}` | deletes a thread or side thread |
| `thread_actions` | `thread_actions.open_side_thread` `{threadId, sideThreadId}` | `{sideThread}`: a new one of that thread |
| `thread_actions` | `thread_actions.delete_sub_agent` `{threadId}` | deletes a sub-agent that has finished |
| `thread_actions` | `thread_actions.stop_terminal` `{terminalId}` | stops a background terminal of a thread or its sub-agents, as **Stop terminal** does on the computer; `not_found` for one that isn't there |
| `usage` | `usage.quota` | `{agents}`: how much of its limits each agent's account has used |
| `usage` | `usage.resume_at_reset` `{threadId}` | the turn that stopped at a limit goes on once that resets |
| `usage` | `usage.resume_now` `{threadId}` | it goes on now: the limit is over already |
| `usage` | `usage.dismiss_limit` `{threadId}` | it doesn't go on |
| `usage` | `usage.forget_limit` `{threadId}` | the same for a sub-agent, by its own id |
| `board` | `board.get` `{projectId, includeOlderDone?}` | `{tasks, epics, doneCount, isSharedCheckout?}`: a project's board |
| `board` | `board.summaries` | `{boards}`: how many tasks each column has, of every project |
| `board` | `board.task` `{taskId}` | `{task, description, agent, thread?}`: one task, who is to work on it, and what its thread runs with |
| `board` | `board.options` `{agent, size?}` | who would work on a task with that set for it, as `compose.options` has it |
| `board` | `board.open_thread` `{projectId}` | `{threadId}`: the project's own thread, made if it isn't there |
| `board` | `board.create_task` `{projectId, title, description?, status?, priority?, size?, epicId?, agent}` | `{task}` |
| `board` | `board.update_task` `{taskId, title?, description?, priority?, size?, epicId?, agent?}` | changes those; `null` for no size or epic |
| `board` | `board.move_task` `{taskId, status, beforeTaskId?}` | to another column, or place in it; not into Done |
| `board` | `board.start_task` `{taskId, agent?}` | `{threadId}`: starts it, with that in place of what's set for it |
| `board` | `board.finish_task` `{taskId, isConfirmed?}` | done; `{needsConfirmation}` when that would lose work, and nothing has changed |
| `board` | `board.delete_task` `{taskId}` | deletes it; its thread, worktree and branch stay |
| `board` | `board.create_epic` `{projectId, title, description?, color?}`, `.update_epic` `{epicId, title?, description?, color?, isArchived?}`, `.delete_epic` `{epicId}` | the board's epics |
| `board` | `board.remove_project` `{projectId}` | removes the project, with its board and every thread in it; its folder stays |
| `board` | topic `board:<project id>` | `changed`: something on it is different |
| `review` | `review.files` `{threadId or projectId, source, after?}` | `{files, after?, base?, isNotARepository?, threadId?}`: what changed in a checkout, without the lines |
| `review` | `review.file` `{threadId or projectId, source, path, origPath?, after?}` | `{file, hunks, after?}`: the lines of one file |
| `review` | `review.comments` `{threadId, after?}` | `{comments, after?}`: those that aren't sent yet |
| `review` | `review.add_comment` `{threadId, commentId, path, startLine, endLine, snippet, body, isRemoved?}`, `.edit_comment` `{threadId, commentId, body}`, `.delete_comments` `{threadId, commentIds}` | changes them |
| `review` | `review.send` `{threadId, text, commentIds, attachments?}` | sends the text, or queues it while a turn runs, and those comments are gone |
| `review` | topic `review:<thread id>` | `comments_changed`: its comments are different |
| `files` | `files.list` `{threadId or projectId, path?, after?}` | `{entries, after?}`: what's in a folder of the checkout |
| `files` | `files.search` `{threadId or projectId, query}` | `{files}`: the files whose path matches, best first |
| `files` | `files.changes` `{threadId or projectId, after?}` | `{files, after?, isNotARepository?}`: what git says of the files; one without a `change` is ignored |
| `files` | `files.text` `{threadId or projectId, path, page? or line?}` | `{path, text, page, pageCount, firstLine, lineCount, isCut?, isBinary?}`: a page of its lines, or the one with that line |
| `files` | `files.bytes` `{threadId or projectId, path, offset}` | `{data, size, version}`: a piece of any file, in base64 |
| `git` | `git.branches` `{threadId or projectId, after?}` | `{branches, after?, isNotARepository?}`: the one that's checked out is `isCurrent` |
| `git` | `git.worktrees` `{threadId or projectId}` | `{worktrees, isNotARepository?}`: the project's, the main checkout (`isPrimary`) included |
| `git` | `git.switch` `{threadId or projectId, worktreePath?, branch, base?}` | checks the branch out, there or in that other worktree of the project's; with `base`, a new one made off that |
| `git` | `git.create_worktree` `{threadId or projectId, branch, base?}` | `{path}`: a worktree for that branch, or for a new one made off `base` |
| `git` | `git.delete_worktree` `{threadId or projectId, path, isForced?}`, `git.delete_branch` `{threadId or projectId, branch, isForced?}` | deletes it; without `isForced`, `failed` with git's words when something would be lost |
| `preferences` | `preferences.get` | the computer's own: `{sideThreads, projectThreads, taskThreads, autoResumeOnLimit, ideCommand, watcherExclude, onboardingDone, sends}`, where the first three are `{agent, model, effort, mode, permission}` |
| `preferences` | `preferences.set` with any of those, also only some of a thread's | all of them, as they are then |
| `drafts` | `drafts.get` `{threadId or projectId or neither}` | `{draft?}`: `{text, attachments?, updatedAt}` |
| `drafts` | `drafts.set` `{threadId or projectId or neither, text, attachments?, updatedAt}` | `{draft}`: the one that's there then, which is another if that was written later |
| `drafts` | topic `drafts:thread:<id>`, `drafts:project:<id>` or `drafts:no_project` | `changed` with its `updatedAt`: someone wrote in it |
| `threads` | topic `thread:<id>` | what happens in it: `{type: "thread", thread}` when its row in the list changes, and `user`, `text`, `tool_call`, `done`, … |

- A method's name starts with its feature. The phone doesn't ask a computer that
  doesn't list it, and one that's asked for something it doesn't have answers
  `unknown_method`.
- The computer checks for each request and topic whether the phone may
  (`rpc.rs`); if not, it answers `not_allowed`. When its user takes some of that
  back, the topics it covered end with `unsubscribed` and `not_allowed`. Over an unencrypted connection
  that's every one of them: there a phone only gets the list and answers prompts.
- Answers come in any order. The computer gives itself 60 seconds for one, and
  the phone waits 65. A message is at most 1 MB, either way. A phone can have 100
  requests under way and follow 100 topics.
- What a phone follows ends with the connection. `hostClient.ts` subscribes
  again on the next one and tells the screen to read anew, since it may
  have missed something. It follows nothing while the app isn't in front.
- The service passes `response`, `event` and `unsubscribed` on to the page
  unread (`Protocol.isForPage`), and keeps nothing of them.

**A thread's transcript** has shapes of its own
(`packages/core/src/remote/transcript.ts`), not the ones the computer's window gets:
those change with every version.

- `threads.history` gives `items`, oldest first: `user`, `reply`, `thinking`, `tool`,
  `note`, `status`, `plan`, `turn_start`, `compaction` and `agent_switch`. Each has the `id` of its
  message and when it was (`at`). A page is about 100 messages, or half a message's
  1 MB, and starts where a turn does if that's near. No `before` in the answer:
  there's nothing older.
- The topic's events say the same as it happens. `text` and `thinking` are what's
  added. `tool_output` is all a running call has said so far. `done` comes once
  the turn is saved. `history_changed` says the thread was cleared or
  compacted: read it anew. `session_lost` `{message?}` says the agent couldn't take
  up its session again (no `message`: that's over), and `history_hidden` `{hidden}`,
  each time the agent connects, whether it can't see what was said before.
- What's too big for one message is cut short on the computer
  (`crates/core/src/remote/transcript.rs`), with a line that says so.
- The phone turns them into what the desktop's own transcript is made of
  (`readTranscript.ts`), so the same code groups and shows it. While a turn runs, a page and the
  events overlap: the phone plays those the page doesn't have yet on it
  (`replayEvents`), and reads the last page again at each turn's end.
- `apps/mobile/src/host/` has the phone's side: `threadHosts.ts` one computer's
  open threads, over `remoteHost.ts` and `hostClient.ts`.

**Writing** is `compose.…` (`packages/core/src/remote/compose.ts`, and
`crates/core/src/remote/compose.rs` on the computer). All of it needs `read_write`.

- The phone never says which agent answers, or whether a turn runs: the
  computer goes by what's picked for the thread, and sends or queues.
- A file goes in pieces of 512 KB, in base64, one after the other, since a message only
  holds 1 MB. `offset` says where a piece belongs. The computer puts them together
  among its attachments, and checks the file as it does one that's attached there. One
  that isn't finished is gone with the connection; one that's never sent is
  cleared away after a day.
- A photo is taken by the phone's camera app (`takePhoto` in `HostLinkPlugin.kt`), into
  the app's cache (`Photos.kt`). The page reads it from there, in pieces too, and has it
  removed. From then on it's a file like any other. In a browser, the demo opens the
  file picker instead.
- `useWriting.ts` is what the message box does, over the same `HostApi` as the
  desktop's. Picking an agent isn't in that: on the desktop the window holds what's
  picked, so the phone's `threadHosts.ts` has its own (`MessagePicks`).

**Starting a thread** is `new_thread.…` (`packages/core/src/remote/newThread.ts`, and
`crates/core/src/remote/new_thread.rs` on the computer). All of it needs
`read_write`. The thread isn't there until its first message is sent, so the phone keeps
what's picked and says it with each request:

```json
{"type": "request", "id": "7", "method": "new_thread.start", "params": {
  "threadId": "0b0e0c5e-6f0f-4a52-9d6b-2f1f6d3f7a10",
  "projectId": "p1",
  "newWorktree": {"branch": "dark-theme", "base": "main"},
  "model": "opus",
  "text": "Add a dark theme"
}}
{"type": "response", "id": "7", "result": {"threadId": "0b0e0c5e-6f0f-4a52-9d6b-2f1f6d3f7a10"}}
```

- `threadId` is a UUID the phone makes up. The computer starts a thread with that id
  once, however often it's asked: an answer can get lost with the connection. The
  phone keeps the id until it knows, and uses another once the message or a pick is
  changed.
- `worktree` is one that `new_thread.checkouts` gave, `newWorktree` one to make: with
  `base` on a new branch, without it on one there is. Everything is checked before a
  worktree is made.
- `command` is a `!command` to run in place of a message. Files go up by
  `compose.upload_…` before.
- The computer never takes a folder from the phone that it doesn't list itself.
- `useNewThread.ts` is what the screen does, `newThreadSettings.ts` what it keeps.

**What's done to a thread itself** is `thread_actions.…`
(`packages/core/src/remote/threadActions.ts`, and
`crates/core/src/remote/thread_actions.rs` on the computer). All of it needs
`read_write`. Finishing a task whose worktree still holds work takes two requests:

```json
{"type": "request", "id": "8", "method": "thread_actions.set_done", "params": {
  "threadId": "t1", "isDone": true
}}
{"type": "response", "id": "8", "result": {"needsConfirmation": {
  "taskId": "k1", "taskNumber": 12, "uncommitted": [" M src/photos.tsx"], "unmergedCommits": []
}}}
{"type": "request", "id": "9", "method": "thread_actions.set_done", "params": {
  "threadId": "t1", "isDone": true, "confirmedTaskId": "k1"
}}
{"type": "response", "id": "9", "result": {}}
```

- `confirmedTaskId` is the task that was asked about, so a thread that got another one
  meanwhile is asked about again.
- `sideThreadId` is a UUID the phone makes up, as for a new thread: asked for again, it's
  the same side thread.
- What changed reaches every phone by the messages the list has anyway. `isDone` on
  a thread is only there for one that's done and still listed, as it runs or waits.
- `useThreadActions.ts` is what the menu does, from the list and from a thread's own
  screen. Clearing, compacting and picking an agent are `compose.…`.
- What runs under a thread is `threads.related`'s. The phone reads that again when the thread's
  `runningSubAgents` or `runningTerminals` is another number (`Thread.tsx`), and after it stopped
  one. The grouping and wording are the computer's (`runningItems.ts` in core).

**Done threads** pile up, so the list only counts them, and a phone asks for them a page at a
time. All of it needs only `read`:

```json
{"type": "done_threads", "done": {"count": 143, "taskCount": 90, "version": "5e1f0c2a9b7d4e63"}}
{"type": "request", "id": "10", "method": "threads.done", "params": {"limit": 5}}
{"type": "response", "id": "10", "result": {
  "threads": [{"id": "t4", "title": "Fix the build", "isDone": true, "updatedAt": 1700000000, …}, …],
  "before": {"updatedAt": 1699990000, "id": "t9"}
}}
{"type": "request", "id": "11", "method": "threads.done", "params": {
  "before": {"updatedAt": 1699990000, "id": "t9"}
}}
```

- `count` is all of them, and `taskCount` those with a board task, which the list's filter can
  hide. `version` is another one whenever anything about any of them is different. The phone
  then reads what it has again (`useDoneThreads.ts`).
- The latest come first. `before` goes with the next request, and still works when that thread is
  gone meanwhile. Without a `before` in the answer there are no more. A page is 100 threads
  if there's no `limit`, and fewer when they'd be over half a message.
- `query` finds those with every word of it in their title, project or task, by fzf's matching.
  The phone searches with it, and ranks what comes with the threads it has.
- `threads.get` has the one that's open (`useThreadRow.ts`).
- `done` and `done_threads` are only for a phone that lists `thread_actions`. One that doesn't
  hears of a done thread only while that runs or waits.

**Usage limits** are `usage.…` (`packages/core/src/remote/usageLimits.ts`, and
`crates/core/src/remote/usage_limits.rs` on the computer). `usage.quota` needs `read`, the others
`read_write`. What a thread waits on is in `threads.status`, and each change to it is a
`rate_limit` event of the thread, without a `rateLimit` once there's none:

```json
{"type": "request", "id": "10", "method": "usage.resume_at_reset", "params": {"threadId": "t1"}}
{"type": "event", "topic": "thread:t1", "payload": {"type": "rate_limit", "rateLimit": {
  "message": "You've hit your 5-hour limit", "resetsAt": 1700003600, "resumes": true
}}}
{"type": "response", "id": "10", "result": {}}
{"type": "request", "id": "11", "method": "usage.quota", "params": {}}
{"type": "response", "id": "11", "result": {"agents": [{
  "agent": {"id": "claude", "name": "Claude Code"}, "asOf": 1700000000,
  "pools": [{"id": "plan", "label": "Plan", "meters": [
    {"id": "five_hour", "window": "PT5H", "usedPercent": 100, "status": "exceeded", "resetsAt": 1700003600, "primary": true}
  ]}]
}]}}
```

- A resumed turn needs its agent running. The computer's window starts it when the thread is
  opened there; for a phone, `usage.resume_at_reset` and `usage.resume_now` do.
- A sub-agent has `limitResetsAt` in `threads.related` while it's stopped at a limit.
- `primary` marks the meters the nav panel's cards have. Home shows one of those (`mainMeter` in
  core). Without the mark, from an older computer, it goes by all of them.
- Nothing tells of a new quota: the phone reads it each time it's looked at, and on Home also when
  a turn ends (`useQuotas.ts`).
  `useUsageLimit.ts` is what the buttons do.

**A board** is `board.…` (`packages/core/src/remote/board.ts`, and
`crates/core/src/remote/board.rs` on the computer). `board.get`, `.summaries`, `.task` and
`.options` need `read`, the others `read_write`. Starting a task with another model than
the one that's set for it, and finishing one whose worktree still holds work:

```json
{"type": "request", "id": "12", "method": "board.start_task", "params": {
  "taskId": "k18", "agent": {"agent": "claude", "model": "opus", "effort": "high"}
}}
{"type": "response", "id": "12", "result": {"threadId": "t18"}}
{"type": "event", "topic": "board:p1", "payload": {"type": "changed"}}
{"type": "request", "id": "13", "method": "board.finish_task", "params": {"taskId": "k12"}}
{"type": "response", "id": "13", "result": {"needsConfirmation": {
  "taskId": "k12", "taskNumber": 12, "uncommitted": [" M src/photos.tsx"], "unmergedCommits": []
}}}
{"type": "request", "id": "14", "method": "board.finish_task", "params": {
  "taskId": "k12", "isConfirmed": true
}}
```

- Moving a task into Done is refused, since finishing one removes its worktree: a phone has to
  ask for that by name.
- `changed` doesn't say what: the phone reads the board again (`useBoard` in
  `packages/client`), and a task that's open (`useTask.ts`). Changes that come together are
  told once. Whether a task's thread runs is in the list, not on the board.
- A board's cards have no descriptions, and of the done tasks only the latest that fit in half a
  message. `doneCount` is all of them.
- The `thread` in `board.task` has the `worktree`'s name to show, and the full `checkoutPath` to copy.
- What's left out of `agent` is as the computer's Settings have it for tasks.
- A card that's moved is shown in its new place at once, and goes back if the
  computer says no.
- `Board.tsx`, `Task.tsx` and `NewTask.tsx` are the screens' containers, `useBoardView.ts`
  what the phone keeps of a board.
- `board.remove_project` deletes the threads one by one and then the project, as the window does. One
  that's gone already is answered as if it was just removed, so it can be asked for again when the answer was
  lost. The window hears of it as `project://removed`. From Home's list: `useProjectActions.ts`.
- A project's `iconPath` is a file in its folder, which the phone reads with `files.bytes`
  once (`useProjectIcons.ts`).

**What changed** is `review.…` (`packages/core/src/remote/review.ts`, and
`crates/core/src/remote/review.rs` on the computer). `review.files`, `.file` and `.comments` need
`read`, the others `read_write`. `source` is `uncommitted` or `branch`:

```json
{"type": "request", "id": "15", "method": "review.files", "params": {"threadId": "t1", "source": "uncommitted"}}
{"type": "response", "id": "15", "result": {"threadId": "t1", "files": [
  {"path": "src/photos.tsx", "change": "modified", "additions": 1, "deletions": 1, "staging": "unstaged", "version": "9c1e"}
]}}
{"type": "request", "id": "16", "method": "review.file", "params": {
  "threadId": "t1", "source": "uncommitted", "path": "src/photos.tsx"
}}
{"type": "response", "id": "16", "result": {
  "file": {"path": "src/photos.tsx", "change": "modified", "additions": 1, "deletions": 1, "staging": "unstaged", "version": "9c1e"},
  "hunks": [{"header": "@@ -9 +9 @@", "text": "-<img />\n+<img alt=\"\" />"}]
}}
{"type": "request", "id": "17", "method": "review.add_comment", "params": {
  "threadId": "t1", "commentId": "7b0c6a0e-3f5d-4a53-9a55-0c1f0f6d8a11", "path": "src/photos.tsx",
  "startLine": 9, "endLine": 9, "snippet": "<img alt=\"\" />", "body": "Say what's on it."
}}
{"type": "event", "topic": "review:t1", "payload": {"type": "comments_changed"}}
```

- A page is at most half a message. Files are paged, and the lines of each: a hunk that doesn't
  fit goes on in the next page (`isContinued`). `version` is another one once what
  changed in the file is. When it changes between two pages, the phone begins with
  the file's first one again, and gives up after three times.
- Paths are relative to the checkout, whose folder the phone isn't told.
- `threadId` in the answer is whose comments are on it: for a project, its own thread, once
  there is one (`board.open_thread` makes it).
- Each comment has an `anchor`, where its lines are in the file now. The computer looks when it's
  asked, so the phone reads them again with the diff.
- `commentId` is a UUID of the phone's: sent twice after a lost answer, the comment is there once.
- `review.send` is `not_found`, and sends nothing, if one of the comments is gone already. The
  phone writes the text (`formatReview` in core), after reading the comments once more.
- Nothing tells that the files changed.
- `Diff.tsx` is the screen's container, `useDiff.ts` reads the files and `useReview.ts` has
  the comments, for the message box too.

**Files** are `files.…` (`packages/core/src/remote/files.ts`, and
`crates/core/src/remote/files.rs` on the computer). All of it needs `read`, and nothing writes:

```json
{"type": "request", "id": "18", "method": "files.list", "params": {"threadId": "t1", "path": "src"}}
{"type": "response", "id": "18", "result": {"entries": [
  {"name": "auth", "isDir": true}, {"name": "middleware.ts"}, {"name": "app.db", "isBinary": true}
]}}
{"type": "request", "id": "19", "method": "files.text", "params": {"threadId": "t1", "path": "server.log", "line": 3002}}
{"type": "response", "id": "19", "result": {
  "path": "server.log", "text": "GET /account 307\n…", "page": 1, "pageCount": 2, "firstLine": 3001, "lineCount": 3400
}}
{"type": "request", "id": "20", "method": "files.bytes", "params": {"threadId": "t1", "path": "logo.png", "offset": 0}}
{"type": "response", "id": "20", "result": {"data": "iVBO…", "size": 48211, "version": "18f2a-48211"}}
```

- Every path has to be in the checkout, links followed. What isn't is refused, as is a thread
  without a project: its folder is the user's home.
- With `read`, a file that git ignores is listed and not opened: `files.text` and `files.bytes`
  answer `not_allowed`, and so does `review.file` for one that was tracked before. The same goes for a
  link to one, and for what's in `.git`. In `review.comments` their `snippet` is empty. The
  computer asks `git check-ignore` each time (`check_open` in `files.rs`).
- Paths are relative to the checkout, in what's asked and answered. `files.text` and
  `files.bytes` also take a whole one, as an agent may have written it.
- A page of text is at most 3,000 lines, as many as the Diff tab shows of a file, and at most half a
  message. A line longer than that is cut (`isCut`).
- `version` is another one once the file is different. When that happens between two pieces,
  the phone begins again, and gives up after three times.
- `Files.tsx` and `File.tsx` are the screens' containers, `useFiles.ts` has the tree and
  the search, `useFile.ts` what's in a file. `FileLinks.tsx` has links and mentions lead there.

**Branches and worktrees** are `git.…` (`packages/core/src/remote/git.ts`, and
`crates/core/src/remote/git.rs` on the computer). `git.branches` and `git.worktrees` need
`read`, the others `read_write`:

```json
{"type": "request", "id": "21", "method": "git.worktrees", "params": {"projectId": "p1"}}
{"type": "response", "id": "21", "result": {"worktrees": [
  {"path": "/home/sam/website", "branch": "main", "isPrimary": true, "isCurrent": true},
  {"path": "/home/sam/website.worktrees/task-12", "branch": "task/12-login"}
]}}
{"type": "request", "id": "22", "method": "git.switch", "params": {"projectId": "p1", "branch": "dark-theme", "base": "main"}}
{"type": "response", "id": "22", "result": {}}
{"type": "request", "id": "23", "method": "git.delete_worktree", "params": {"projectId": "p1", "path": "/home/sam/website.worktrees/task-12"}}
{"type": "response", "id": "23", "error": {"code": "failed", "message": "… contains modified or untracked files, use --force to delete it"}}
```

- With a `threadId` it's the thread's checkout whose branch is switched, with a `projectId` the
  main one, or the worktree `worktreePath` names: a new thread that's to work there isn't there
  yet. Worktrees are the project's in either case.
- The computer takes only a branch, a base and a worktree that it lists itself; others are
  `not_found`. Deleting the main checkout, or the one that's asked about, is refused.
- A thread without a project has none of this: its folder is the user's home.
- `Git.tsx` is the screen's container, and `useGit.ts` reads both lists.

**The computer's preferences** are `preferences.…` (`packages/core/src/remote/preferences.ts`, and
`crates/core/src/remote/preferences.rs` on the computer). `preferences.get` needs `read`,
`preferences.set` `read_write`:

```json
{"type": "request", "id": "24", "method": "preferences.set", "params": {"taskThreads": {"agent": "claude", "effort": "high"}}}
{"type": "response", "id": "24", "result": {
  "sideThreads": {"agent": "", "model": "", "effort": "", "mode": "", "permission": "ask_first"},
  "projectThreads": {"agent": "", "model": "", "effort": "", "mode": "", "permission": "ask_first"},
  "taskThreads": {"agent": "claude", "model": "", "effort": "high", "mode": "", "permission": "ask_first"},
  "autoResumeOnLimit": true, "ideCommand": "code", "watcherExclude": ["**/.git"], "onboardingDone": true,
  "sends": {"finished": true, "failed": true, "usageLimit": true, "prompts": true}
}}
```

- What's left out stays as it is. An empty text isn't set.
- `sends` is what the computer tells its phones, which a phone can only read. A computer that's too old
  leaves it out.
- `watcherExclude` with a pattern that isn't one is `failed`, and nothing changes.
- What a device keeps for itself isn't in there: the phone's own is in `devicePreferences.ts`, under one
  key of the page's storage.

**Drafts** are `drafts.…` (`packages/core/src/remote/drafts.ts`, and `crates/core/src/remote/drafts.rs` on the
computer). All of them need `read_write`, the topics too, as a message box does:

```json
{"type": "subscribe", "topic": "drafts:thread:t1"}
{"type": "request", "id": "25", "method": "drafts.set", "params": {"threadId": "t1", "text": "Also check", "updatedAt": 1790000000000}}
{"type": "response", "id": "25", "result": {"draft": {"text": "Also check", "updatedAt": 1790000000000}}}
{"type": "event", "topic": "drafts:thread:t1", "payload": {"type": "changed", "updatedAt": 1790000000000}}
```

- `updatedAt` is epoch milliseconds, and the later one wins. The computer takes one from the
  future as now.
- `attachments` are the ids of files that were sent up; those that are gone are left out.
- A thread or project that isn't there is `not_found`, and the phone drops the draft.
- `drafts.ts` has the phone's copies, one store per computer (`threadHosts.ts`), which gives the
  computer what it's missing with each connection.

**Access.** `access` is `{level}`, which is `read` or `read_write`. The page has it for each
computer (`ComputerLink.access`), to show only what's possible there. From a
computer that doesn't say, or with a level the app doesn't know, it's
`read`. The computer doesn't rely on any of this: it checks by itself.

**Encryption.** The WebSocket is `wss://`, with a certificate the computer made
itself. Its SHA-256 is all the phone looks at (`CertificatePin.kt`), and keeps from
the first `welcome` over it (`Computer.certificate`):

| The phone | It connects |
|---|---|
| knows the computer's certificate | encrypted, to that certificate only |
| doesn't, as for a new computer or one paired before there was encryption | encrypted, to any certificate, which it then keeps |
| doesn't, and the computer hangs up on that | unencrypted: its app is too old |

The computer's answer to an unencrypted WebSocket has the header `X-AI-Leash-TLS`
when it can encrypt. The phone hangs up on seeing it, before it says its token:
something kept the encrypted connection from working. It tries again later as
usual.

A phone paired before there was encryption has said its id and its token for
anyone on the network to read. So the first time it comes encrypted, it goes by a
new id (`DeviceId.kt` makes it from the certificate) and gets a new token, and
the old ones stop working.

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
| `threads` | the `threads.…` requests and the topic `thread:<id>` |
| `access` | what the phone may do: `access` in `welcome`, and the message `access` |
| `compose` | the `compose.…` requests and the topic `compose:<id>` |
| `new_thread` | the `new_thread.…` requests |
| `thread_actions` | the `thread_actions.…` requests, and what's said of done threads: `isDone`, `done` and `done_threads` |
| `usage` | the `usage.…` requests |
| `board` | the `board.…` requests and the topic `board:<project id>` |
| `review` | the `review.…` requests and the topic `review:<thread id>` |
| `files` | the `files.…` requests |
| `git` | the `git.…` requests |
| `preferences` | the `preferences.…` requests |
| `drafts` | the `drafts.…` requests and the topics `drafts:…` |
| `plan_feedback` | `feedback` in `answer_permission`: the phone only offers it to a computer that lists this |

They use the highest version both speak, and the computer sends only the parts
the phone listed. `Link.kt` gives the page the newest version of each
(`ComputerLink.protocols`), and `olderApp` in core says which app is behind; with none
in common there's `outdated` instead, from `refused` or the `welcome` itself. The distraction killer isn't one of them: it's all on the phone.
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

- **Refusing unencrypted connections**, on both sides, once no supported version
  needs them.
- **A thread's** and a board's Actions and terminals under **Tools**.
- **Adding a project.**
- **The computer's preferences** in the phone's settings.
- **Opening a thread from its notification**: that opens the app on its computer.
- **Images** in a thread.
