import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLead } from "../server/tools/createLead.js";

let dir: string;
let leadsFile: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "leads-test-"));
  leadsFile = path.join(dir, "leads.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const readLeads = async (file = leadsFile): Promise<Record<string, unknown>[]> =>
  JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>[];

const validArgs = {
  customerName: "Jordan Lee",
  contact: "jordan.lee@example.com",
  tradeIn: { year: 2018, make: "Honda", model: "Civic", km: 92000, condition: "good", estimateLow: 10100, estimateHigh: 12100 },
  carsOfInterest: ["STK-1001"],
  notes: "Wants an in-person appraisal.",
};

describe("createLead", () => {
  it("appends a pending_review lead with an id and timestamp and returns the id", async () => {
    const result = await createLead(validArgs, { leadsFile });
    expect(result).toMatchObject({ status: "pending_review" });
    const leadId = (result as { leadId: string }).leadId;
    expect(leadId).toMatch(/\S/);

    const leads = await readLeads();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ ...validArgs, id: leadId, status: "pending_review" });
    expect(Number.isNaN(Date.parse(String(leads[0]?.createdAt)))).toBe(false);
  });

  it("appends to existing leads and gives each a different id", async () => {
    const first = await createLead(validArgs, { leadsFile });
    const second = await createLead({ customerName: "Sam Park", contact: "+1 (555) 123-4567" }, { leadsFile });
    const leads = await readLeads();
    expect(leads.map((lead) => lead.customerName)).toEqual(["Jordan Lee", "Sam Park"]);
    expect((first as { leadId: string }).leadId).not.toBe((second as { leadId: string }).leadId);
  });

  it("needs only a name and contact; tradeIn, cars and notes are optional", async () => {
    await createLead({ customerName: "Sam Park", contact: "555-123-4567" }, { leadsFile });
    expect((await readLeads())[0]).toMatchObject({ customerName: "Sam Park", carsOfInterest: [] });
  });

  it("creates the leads file and its directory when missing", async () => {
    const nested = path.join(dir, "a", "b", "leads.json");
    await createLead(validArgs, { leadsFile: nested });
    expect(await readLeads(nested)).toHaveLength(1);
  });

  it("uses LEADS_FILE when no path is passed, read at call time", async () => {
    const previous = process.env.LEADS_FILE;
    process.env.LEADS_FILE = leadsFile;
    try {
      await createLead(validArgs);
    } finally {
      if (previous === undefined) delete process.env.LEADS_FILE;
      else process.env.LEADS_FILE = previous;
    }
    expect(await readLeads()).toHaveLength(1);
  });

  it("rejects stock numbers that are not in inventory and writes nothing", async () => {
    const result = await createLead({ ...validArgs, carsOfInterest: ["STK-1001", "STK-9999"] }, { leadsFile });
    expect(result).toMatchObject({ error: expect.stringContaining("stock") });
    expect(JSON.stringify(result)).toContain("STK-9999");
    expect(JSON.stringify(result)).not.toContain("STK-1001");
    await expect(readFile(leadsFile, "utf8")).rejects.toThrow();
  });

  it.each([
    ["missing name", { contact: "a@b.co" }],
    ["blank name", { customerName: "  ", contact: "a@b.co" }],
    ["missing contact", { customerName: "Sam" }],
    ["contact that is neither email nor phone", { customerName: "Sam", contact: "call me anytime" }],
    ["phone with too few digits", { customerName: "Sam", contact: "555-12" }],
    ["unknown field", { customerName: "Sam", contact: "a@b.co", offerAmount: 40000 }],
    ["notes too long", { customerName: "Sam", contact: "a@b.co", notes: "x".repeat(1001) }],
    ["bad trade-in condition", { customerName: "Sam", contact: "a@b.co", tradeIn: { condition: "mint" } }],
    ["estimate low above high", { customerName: "Sam", contact: "a@b.co", tradeIn: { estimateLow: 12100, estimateHigh: 10100 } }],
    ["unknown trade-in field",{ customerName: "Sam", contact: "a@b.co", tradeIn: { value: 50000 } }],
    ["carsOfInterest not an array", { customerName: "Sam", contact: "a@b.co", carsOfInterest: "STK-1001" }],
    ["not an object", "Jordan Lee"],
  ])("returns a ToolError for %s and writes nothing", async (_label, args) => {
    const result = await createLead(args, { leadsFile });
    expect(result).toMatchObject({ error: expect.any(String) });
    await expect(readFile(leadsFile, "utf8")).rejects.toThrow();
  });

  it("does not corrupt the file under concurrent writes", async () => {
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => createLead({ customerName: `Customer ${i}`, contact: `c${i}@example.com` }, { leadsFile })),
    );
    const leads = await readLeads();
    expect(leads).toHaveLength(25);
    expect(new Set(leads.map((lead) => lead.id)).size).toBe(25);
    expect(new Set(results.map((r) => (r as { leadId: string }).leadId)).size).toBe(25);
    expect(await readdir(dir)).toEqual(["leads.json"]);
  });

  it("refuses to overwrite a corrupt leads file, and later writes still succeed", async () => {
    await writeFile(leadsFile, '[{"contact": "secret@example.com"');
    await expect(createLead(validArgs, { leadsFile })).rejects.toThrow(/^leads\.json is not valid JSON$/);
    expect(await readFile(leadsFile, "utf8")).toBe('[{"contact": "secret@example.com"');

    await writeFile(leadsFile, "{ not json");
    await expect(createLead(validArgs, { leadsFile })).rejects.toThrow();
    expect(await readFile(leadsFile, "utf8")).toBe("{ not json");

    await writeFile(leadsFile, "[]");
    await createLead(validArgs, { leadsFile });
    expect(await readLeads()).toHaveLength(1);
  });
});
