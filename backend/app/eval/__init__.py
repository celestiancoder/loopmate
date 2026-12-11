"""Evaluation_Harness (Req 22.10, 22.11, P1; task 47).

An offline tool that sends a FIXED set of sample songs (`corpus.json`) through the same input building,
provider call and Suggestion_Validator the app uses, and reports how good the answers are:

* schema-valid rate, validator pass rate, fallback rate and latency (the metrics the spec asks for)
* variety: ideas per answer and how different the ideas in one answer are from each other

Run it with `python -m app.eval` (see `__main__.py` or the README). It writes nothing to the database,
skips the response cache and the quotas, and never logs keys or prompt text. Tests use the mock and
rule-based providers only, so no test calls Gemini.
"""
