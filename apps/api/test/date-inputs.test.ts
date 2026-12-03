/**
 * Dates typed into forms arrive as "YYYY-MM-DD" strings. Guards against the regression where the customer
 * schema's pattern lost its backslashes (/^d{4}-d{2}-d{2}/) and rejected every real date. No database needed.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { customerCreateSchema, customerUpdateSchema, identifierAddSchema } from "@mfcrm/contracts";

const ID = "00000000-0000-4000-8000-000000000001";
const person = { customerType: "INDIVIDUAL" as const, firstName: "Mwila", lastName: "Banda" };

describe("customer date fields", () => {
  it("accept a valid date, a Date object and an empty field", () => {
    const born = customerCreateSchema.parse({ ...person, dateOfBirth: "1990-04-15" });
    assert.equal(born.dateOfBirth?.toISOString().slice(0, 10), "1990-04-15");
    assert.ok(customerCreateSchema.parse({ ...person, dateOfBirth: new Date("1990-04-15") }).dateOfBirth instanceof Date);
    assert.equal(customerCreateSchema.parse({ ...person, dateOfBirth: "" }).dateOfBirth, undefined);
    assert.equal(customerUpdateSchema.parse({ id: ID, ...person, dateOfBirth: "1985-12-31" }).dateOfBirth?.getUTCFullYear(), 1985);
    const nrc = identifierAddSchema.parse({ customerId: ID, type: "PASSPORT", value: "ZN123456", expiresAt: "2030-01-31" });
    assert.equal(nrc.expiresAt?.toISOString().slice(0, 10), "2030-01-31");
  });

  it("reject text that isn't a date, and impossible dates", () => {
    for (const bad of ["15/04/1990", "dddd-dd-dd", "1990-13-45", "yesterday"]) {
      assert.equal(customerCreateSchema.safeParse({ ...person, dateOfBirth: bad }).success, false, bad);
    }
    assert.equal(identifierAddSchema.safeParse({ customerId: ID, type: "PASSPORT", value: "ZN123456", expiresAt: "31-01-2030" }).success, false);
  });
});
