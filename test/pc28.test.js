import test from "node:test";
import assert from "node:assert/strict";
import { calculatePC28 } from "../src/pc28.js";
import { parseBCLCPayload } from "../src/bclc.js";
import { buildBCLCScheduleStatus } from "../src/schedule.js";
import { DynamicProxyManager, normalizeProxyAddress, maskProxy } from "../src/proxy.js";

const sampleNumbers = [48, 1, 72, 44, 22, 63, 32, 6, 16, 54, 68, 57, 30, 33, 67, 13, 41, 75, 76, 38];

test("calculate Canadian PC28 digits from 20 BCLC Keno numbers", () => {
  const pc28 = calculatePC28(sampleNumbers);
  assert.deepEqual(pc28.sortedNumbers, [1, 6, 13, 16, 22, 30, 32, 33, 38, 41, 44, 48, 54, 57, 63, 67, 68, 72, 75, 76]);
  assert.deepEqual(pc28.digits, [0, 4, 5]);
  assert.equal(pc28.sum, 9);
  assert.equal(pc28.result, "0+4+5=9");
});

test("parse BCLC WinningNumbers XML", () => {
  const body = `<WinningNumbers>
<NextKenoDraw>00:00:48</NextKenoDraw>
<draw>3452179</draw>
<bonus>1</bonus>
<num>48</num><num>1</num><num>72</num><num>44</num><num>22</num>
<num>63</num><num>32</num><num>6</num><num>16</num><num>54</num>
<num>68</num><num>57</num><num>30</num><num>33</num><num>67</num>
<num>13</num><num>41</num><num>75</num><num>76</num><num>38</num>
<drawDate>2026-07-02T04:54:00</drawDate>
</WinningNumbers>`;

  const draw = parseBCLCPayload(body);
  assert.equal(draw.issue, "3452179");
  assert.equal(draw.result, "0+4+5=9");
  assert.equal(draw.openedAt, "2026-07-02T19:54:00+08:00");
  assert.equal(draw.nextKenoDrawSeconds, 48);
});

test("parse JSON payload with numeric draw", () => {
  const draw = parseBCLCPayload(
    JSON.stringify({
      draw: 3452179,
      drawDate: "2026-07-02T04:54:00.000",
      numbers: sampleNumbers
    })
  );
  assert.equal(draw.issue, "3452179");
  assert.deepEqual(draw.digits, [0, 4, 5]);
  assert.equal(draw.openedAt, "2026-07-02T19:54:00+08:00");
});

test("BCLC maintenance window is DST-aware", () => {
  const summer = buildBCLCScheduleStatus({
    now: new Date("2026-07-23T11:15:00Z"),
    latest: { issue: "1", openedAtUtc: "2026-07-23T11:14:00Z" }
  });
  assert.equal(summer.status, "maintenance");
  assert.equal(summer.paused, true);
  assert.equal(summer.bclc.isDaylightSavingTime, true);
  assert.equal(summer.maintenance.startAtBCLC, "2026-07-23T04:00:00-07:00");
  assert.equal(summer.maintenance.startAtOutput, "2026-07-23T19:00:00+08:00");

  const winter = buildBCLCScheduleStatus({
    now: new Date("2026-01-15T12:15:00Z"),
    latest: { issue: "1", openedAtUtc: "2026-01-15T12:14:00Z" }
  });
  assert.equal(winter.status, "maintenance");
  assert.equal(winter.paused, true);
  assert.equal(winter.bclc.isDaylightSavingTime, false);
  assert.equal(winter.maintenance.startAtBCLC, "2026-01-15T04:00:00-08:00");
  assert.equal(winter.maintenance.startAtOutput, "2026-01-15T20:00:00+08:00");
});

test("latest draw staleness pauses outside scheduled maintenance", () => {
  const status = buildBCLCScheduleStatus({
    now: new Date("2026-07-23T12:00:00Z"),
    latest: { issue: "1", openedAtUtc: "2026-07-23T11:52:30Z" },
    staleAfterMs: 420000
  });
  assert.equal(status.status, "stale");
  assert.equal(status.paused, true);
});

test("dynamic proxy text response is normalized", () => {
  assert.equal(normalizeProxyAddress("1.2.3.4:8080\n"), "http://1.2.3.4:8080");
  assert.equal(normalizeProxyAddress("http://user:pass@1.2.3.4:8080"), "http://user:pass@1.2.3.4:8080");
  assert.equal(maskProxy("http://user:pass@1.2.3.4:8080"), "http://***:***@1.2.*.4:8080");

  const manager = new DynamicProxyManager({
    providerUrl: "https://m.novproxy.com/invite/11v567cvj"
  });
  assert.equal(manager.status().providerUrl, "https://m.novproxy.com/invite/11v567cvj");
});
