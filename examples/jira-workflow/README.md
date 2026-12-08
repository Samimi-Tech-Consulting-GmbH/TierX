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

## Direct comment example

`direct-comment.json` is a separate, opt-in workflow, not an upgrade to the
Forge notification example. In **Tools & integrations → Jira direct connections**,
create a connection for a test Cloud ID and project, grant the disposable tenant,
and supply a scoped service-account token. The read-only permission check uses
the first allowed project; Jira still enforces issue visibility on delivery.
Replace the example's model profile and connection codes, publish it for that
tenant, and bind a separate synthetic Jira entry. Use a disposable Jira issue
with a new timestamp and synthetic host, e.g.
`{"result":{"_time":"<current ISO-8601 time>","host":"SYNTHETIC-LAB"}}`.
Never put tokens in the graph.

The workflow saves the verified issue ID from `trigger.jira.issue_id` as
`vars.jira_issue_id`, then uses that variable as the direct comment destination.
Debug's **Run context** shows the assignment and the value passed to the comment
step; the delivery section shows Jira's comment ID or the safe failure state.
The existing Forge acknowledgement remains. Do not add a **Notify Jira** node
to this example unless you intentionally want a second final comment. When
delivery is uncertain, check the issue before attempting another submission.

For generic workflows, **Set variables** works with JSON literals and existing
field paths. Use `vars.<name>` in Decisions, Outputs or approved tool/webhook
argument mappings. Values follow the branch, and child playbooks receive a
snapshot; return a value through the child Output to save it in the parent.
