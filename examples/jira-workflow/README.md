# Jira-triggered multi-playbook investigation

`multi-playbook.json` contains a synthetic raw alert, two evidence playbooks and
a ten-node workflow with canvas positions. It does not configure a default
workflow, grant any credentials, or write to Jira by itself.

1. In Workflow Studio, create or select a tested structured-output model
   profile for a synthetic tenant. Replace `local-analysis` in the three graphs
   with its profile code, and make sure the tenant accepts the SPLUNK source.
2. Create and publish the two playbooks by their exact codes. In the editor,
   import each item's `configuration` object using **Advanced graph import**.
   The playbooks return evidence; they do not persist a verdict or send a notice.
3. Create and publish the workflow the same way. The Entry node is **Jira**, and
   the selector has two reviewed candidates and a maximum of two selections.
   Grant a Jira site connection in the workflow's **Ingestion** tab and configure
   Forge with the fixed workflow Jira URL and that site's connection credentials.
4. Put only the `fixture` object in a new synthetic Jira issue, refreshing its
   timestamp and event ID for a new test, then use **Send to TierX**. Use the same
   unchanged issue payload for an idempotency check. Verify Debug shows the
   selection and selected children, then verify the final comment and delivery
   receipt on the originating issue. A `QUEUED` notification is not a receipt.

The model may select fewer playbooks or return no match. The configured
confidence threshold or no-match path uses the explicit fallback. The example
demonstrates multi-selection when both are selected; do not treat a fallback-only
or single-child run as evidence that both executed. One selected child failure
fails the router after the others finish. No misleading partial report is posted
by this example. The report remains on the initiating alert, not the cluster.

For REST ingress, configure a separate workflow with a REST/webhook entry. REST
input does not acquire authenticated Jira issue provenance and this example's
strict Notify Jira node would reject it.

The runtime regression test compiles and executes this exact graph using a
local structured model-response fixture; the Forge renderer is tested separately.
Those tests make no real Jira requests or model inference calls.
