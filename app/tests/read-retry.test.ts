/** A failed table read is not kept: the next access reads again (a missing table is kept). */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";

describe("failed reads are not cached", () => {
  it("BuffEvaluator reads a tree again after a failure", async () => {
    let treeReads = 0;
    let fail = true;
    const tables: Record<string, unknown> = {
      "buff/buff_data": { "(1, 1)": { logic_tree_data: ["t1"] } },
      "data/buff_level_data": {},
    };
    const getTable = async (key: string) => {
      if (key === "tree/t1") {
        treeReads++;
        if (fail) throw new Error("database busy");
        return { tree_info: { entry_node: 1 }, node_list: {} };
      }
      if (key in tables) return tables[key];
      throw new Error(`table ${key} is not in the cache`);
    };
    const ev = new BuffEvaluator(getTable as never);
    await ev.evaluate(1, 1);
    expect(treeReads).toBe(3); // tried three times
    fail = false;
    await ev.evaluate(1, 1); // not kept: reads again and succeeds
    expect(treeReads).toBe(4);
    await ev.evaluate(1, 1); // the good answer is kept
    expect(treeReads).toBe(4);
  });

  it("a missing table is an answer that stays", async () => {
    let reads = 0;
    const getTable = async (key: string) => {
      if (key === "tree/t1") reads++;
      if (key === "buff/buff_data")
        return { "(1, 1)": { logic_tree_data: ["t1"] } };
      throw new Error(`table ${key} is not in the cache`);
    };
    const ev = new BuffEvaluator(getTable as never);
    await ev.evaluate(1, 1);
    await ev.evaluate(2, 1);
    expect(reads).toBe(1);
  });
});
