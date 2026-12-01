import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canUserReadLeadInBranch } from "../src/modules/customers/customers.service.js";

describe("lead branch access", () => {
  it("allows lead readers in their primary or explicitly assigned branch", () => {
    const user = { branchId: "branch-a", branchAccess: [{ branchId: "branch-b" }], permissions: ["leads.read"] };
    assert.equal(canUserReadLeadInBranch(user, "branch-a"), true);
    assert.equal(canUserReadLeadInBranch(user, "branch-b"), true);
  });

  it("allows all-branch lead readers and rejects users without the required scope or permission", () => {
    assert.equal(canUserReadLeadInBranch({ branchId: null, branchAccess: [], permissions: ["leads.read", "data.all_branches"] }, "branch-a"), true);
    assert.equal(canUserReadLeadInBranch({ branchId: "branch-a", branchAccess: [], permissions: [] }, "branch-a"), false);
    assert.equal(canUserReadLeadInBranch({ branchId: "branch-a", branchAccess: [], permissions: ["leads.read"] }, "branch-b"), false);
  });
});
