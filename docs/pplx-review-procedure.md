# Perplexity review mechanics

[Policy](../REVIEW_POLICY.md). [Owner quotes and sources](owner-process-rules.md#perplexity).

The server Firefox's authenticated Perplexity session exposes WebDriver BiDi.
The team endpoint is ws://127.0.0.1:9223/session.
The public PR URL is the input; the head argument binds the receipt.

~~~bash
PPLX_BIDI_WS=ws://127.0.0.1:9223/session node tools/pplx-review.mjs <PR-URL> <full-head-SHA> /absolute/output/review.txt
~~~

The runner captures the answer and reports its exit status. Read the complete
answer and compare findings with the named source head. Record the actual model,
completion state, source-access limitations, failures and saved answer.
A receipt for another head does not describe changed code.

There is no replacement-review ladder or mandatory model family here. RT's Dec 7
load instruction changes concurrency, not the required review. The Dec 12
catch-up order specifies newest first, one at a time alongside new work.
Completed receipts are evidence to reconcile before another submission.
