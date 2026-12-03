# Usability test script — staff sessions

Use this to watch real staff use the CRM before go-live. It finds problems an expert review can't: the
words people actually look for, where they hesitate, and what they expect to happen.

## Set-up

- **Who:** 5 people per round is enough to find most problems. Mix roles: 2 loan officers, 1 branch
  manager, 1 customer service officer, 1 head-office administrator. Avoid people who helped build or
  configure the CRM.
- **Where:** their own laptop or branch PC, on **staging** (never production), signed in with a test
  account that has their real role. Load realistic but **fictional** customers, leads and tickets
  beforehand. Never use real customer data.
- **Time:** 45 minutes each: 5 intro, 30 tasks, 10 wrap-up.
- **People:** one facilitator (reads tasks, stays quiet), one note-taker. With consent, record the screen
  and voice.

## What the facilitator says

> "We're testing the CRM, not you. There are no wrong answers. If something is confusing, that's exactly
> what we need to know. Please think aloud as you go: say what you're looking for and what you expect to
> happen. I can't help during the tasks, because we want to see what happens when you're on your own.
> You can stop at any time."

During tasks: don't point, don't explain. If asked, reply "What would you do if I weren't here?" Move on
after 5 minutes on one task and note it as not completed.

## Tasks

Read each task aloud and hand it over on a card. Note **completed / completed with help / not completed**,
time taken, wrong turns, and anything said aloud.

| # | Role | Task (as read to the participant) | Done when |
|---|---|---|---|
| 1 | All | "Sign in and tell me what needs your attention today." | They name at least 2 things from the dashboard or bell |
| 2 | Loan officer | "A walk-in, Mary Phiri, 0977 123 456, wants a K15,000 business loan. Record her as a new lead." | Lead form filled correctly (on staging, they may save) |
| 3 | Loan officer | "Find customer *[name]* using only their phone number and tell me their loan balance." | Correct balance stated |
| 4 | Loan officer | "This customer brought a payslip (use the sample file). Add it to their record." | Upload done, type chosen |
| 5 | Loan officer | "Set yourself a reminder to call *[customer]* tomorrow at 10:00." | Task with reminder exists |
| 6 | Branch manager | "Which of your officers has the most overdue tasks? Give one of their open leads to someone else." | Correct officer; lead reassigned |
| 7 | Branch manager | "A document is waiting for you to check. Check it, then reject it because the photo is blurred, and ask for a new copy." | Rejected with reason and resubmission |
| 8 | Customer service | "A customer has texted asking why their repayment isn't showing. Reply, then log it as a complaint." | Reply sent; ticket created from the conversation |
| 9 | Customer service | "Which tickets are past their deadline? Escalate the oldest to your manager." | Correct ticket escalated with reason |
| 10 | Administrator | "How many leads converted last month, and from which source did most come? Export it for the owner." | Right numbers; CSV downloaded |
| 11 | Administrator | "Set up automation: when a lead over K50,000 is created, the owner gets a task to call within 4 hours. Send it for approval." | Workflow submitted (a second person approves) |
| 12 | Administrator | "A new officer starts Monday at the Kitwe branch. Give them access." | User created with right role and branch |
| 13 | All | "Make sure you get an SMS when a ticket is escalated to you." | Number confirmed; SMS preference on |

Pick 6–8 tasks per person that match their role. Always include task 1.

## After the tasks

1. "What was the most frustrating part?"
2. "What was easier than you expected?"
3. "Is there anything you do today (on paper or in Excel) that you couldn't see how to do here?"
4. The **System Usability Scale** (SUS): ten statements, each rated 1–5 (strongly disagree → strongly
   agree):
   1. I think that I would like to use this system frequently.
   2. I found the system unnecessarily complex.
   3. I thought the system was easy to use.
   4. I think that I would need the support of a technical person to be able to use this system.
   5. I found the various functions in this system were well integrated.
   6. I thought there was too much inconsistency in this system.
   7. I would imagine that most people would learn to use this system very quickly.
   8. I found the system very cumbersome to use.
   9. I felt very confident using the system.
   10. I needed to learn a lot of things before I could get going with this system.

   Score: for odd items subtract 1 from the rating; for even items subtract the rating from 5; add them up
   and multiply by 2.5 (0–100). Around 68 is average; aim for 75+ before go-live.

## Recording results

For each problem seen: task, what happened, how many participants hit it, and severity:
**Blocker** (couldn't finish), **Major** (finished with great difficulty or a serious error, e.g. wrong
customer), **Minor** (hesitation, a wrong turn), **Cosmetic**. Fix blockers and majors, then run a second
round with 3–5 different people.
