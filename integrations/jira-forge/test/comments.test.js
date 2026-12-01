import assert from "node:assert/strict";
import test from "node:test";
import { finalComment } from "../src/lib/comments.js";

test("final Jira comment preserves multi-playbook findings and links to the initiating alert", () => {
  const comment = JSON.stringify(finalComment({
    submission_id: "submission",
    delivery_id: "delivery",
    alert_path: "/dashboard/tenant/alerts/alert",
    result: { headline: "Synthetic alert", narrative: "Summary", findings: ["Endpoint evidence", "Correlation evidence"],
      confidence: "LOW", recommended_actions: ["Review evidence"] },
  }, { baseUrl: "https://tierx.example.com" }));
  for (const text of ["Summary", "Endpoint evidence", "Correlation evidence", "Review evidence",
    "https://tierx.example.com/dashboard/tenant/alerts/alert", "FINAL/submission/delivery"]) {
    assert.ok(comment.includes(text));
  }
});

test("findings-only workflow reports do not render a missing-narrative placeholder", () => {
  const comment = JSON.stringify(finalComment({
    result: { findings: ["Recorded evidence"] },
  }, { baseUrl: "https://tierx.example.com" }));
  assert.ok(comment.includes("Recorded evidence"));
  assert.ok(!comment.includes("No narrative"));
});
