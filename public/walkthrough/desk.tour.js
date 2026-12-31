/* The client desk walkthrough. Steps point at data-tour="..." markers in pages/desk.html.
   Changing the desk? Update the matching step here. Added something clients should know about?
   Add a step with since: <next version> and raise version: people who've seen the old one are shown
   only the new steps. Then run: npm run check-tour
   Wording: say what it's for, not how it works. No tool or vendor names. Under 40 words a step. */
(function () {
  const T = (n) => `[data-tour="${n}"]`, tab = (n) => `.tabs [data-tab="${n}"]`, first = (n) => (n || "").trim().split(/\s+/)[0];
  window.DESK_TOUR = {
    id: "desk",
    version: 1,
    label: "Walkthrough",
    home: tab("inbox"),
    // The Signals HQ team isn't offered it automatically; they can run it from the button
    auto: (c) => !c.team,
    ready: () => /active audience/.test(document.getElementById("wsMeta")?.textContent || ""),
    busy: () => !!document.querySelector("dialog[open],#drawer:not([hidden]),#stage:not([hidden])"),
    intro: {
      title: (c) => (first(c.name) ? `Welcome to your desk, ${first(c.name)}` : "Welcome to your desk"),
      body: "This is where companies in your market show up when they have a reason to buy. Take two minutes and you'll know where everything is.",
    },
    news: { title: "Something new on your desk" },
    steps: [
      { id: "tabs", open: tab("inbox"), target: T("tabs"), title: "Signals first, then leads",
        body: "Signals are companies we found for you. Accept one and it becomes a lead. Today shows what to do next on the leads you're working." },
      { id: "signal", open: tab("inbox"), target: T("signal"), title: "One company, one reason to call",
        body: "Each card says what happened and why it matters to you. Promote means a strong fit, so start there. Review means it needs your eye. The number is how well it fits.",
        else: { target: ".empty", title: "Your signals land here", body: "Each one is a company, what happened there and why it matters to you. There's nothing waiting in this view right now." } },
      { id: "decide", open: tab("inbox"), target: T("decide"), when: (c) => c.canWrite, title: "Accept it or dismiss it",
        body: "Accept the ones worth a call. Dismiss the rest and pick a reason. The next sweep uses your reasons to get closer to what you want." },
      { id: "plan", target: T("plan"), title: "Your lead balance",
        body: "Looking at signals is free. Accepting one uses a lead from your plan. This shows how many you have left and when they renew or end." },
      { id: "leads", open: tab("leads"), target: T("lead"), title: "Everything you've accepted",
        body: "Each lead keeps its stage and its next step. Open one for the reason to call, who to talk to and messages to start from.",
        else: { target: ".empty", title: "Accepted signals live here", body: "Once you accept a signal it moves here, with the reason to call, who to talk to and messages to start from." } },
      { id: "playbook", open: [tab("leads"), T("lead")], target: T("playbook"), close: "#dClose", title: "Pick how you'll work it",
        body: "A playbook sets the steps: when to call, when to message and what to say. Tick them off as you go. You can switch playbooks at any time." },
      { id: "today", open: tab("today"), target: T("today"), title: "Start your day here",
        body: "Everything due today, across all your leads. Pick your name beside Working as, near the top, so your steps are logged under you." },
      { id: "audiences", open: tab("audiences"), target: T("audiences"), title: "Who we listen for",
        body: "An audience is your ideal customer: industry, size, territory and the signals that count. If the wrong companies keep showing up, this is the place to fix it." },
      { id: "alerts", open: tab("setup"), target: T("alerts"), when: (c) => c.canWrite, title: "Hear about new signals by email",
        body: "Add the people who should get an email when strong signals land, then choose daily, weekly or right away." },
      { id: "again", open: tab("inbox"), target: T("walkthrough"), title: "Run this again any time",
        body: "The walkthrough lives here. You can also turn it off. When something on your desk changes, we'll show you just that part." },
    ],
  };
})();
