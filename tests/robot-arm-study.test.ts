import { describe, expect, it } from "vitest";
import { auditParameterization } from "../lib/scad/audit";
import { createRobotArmStudy } from "../lib/studio/v2/studies/robotArm";

describe("2-link robot arm study", () => {
  it("is a complete robot graph with audited parts", () => {
    const document = createRobotArmStudy();
    expect(document.name).toBe("2-link robot arm");
    expect(document.definitions).toHaveLength(3);
    expect(document.instances).toHaveLength(3);
    expect(document.joints).toHaveLength(2);
    expect(document.drivers).toHaveLength(2);

    for (const definition of document.definitions) {
      const audit = auditParameterization(definition.source);
      expect(audit.ok, `${definition.name}: ${audit.message}`).toBe(true);
    }
  });

  it("connects the arm with two limited revolute joints", () => {
    const document = createRobotArmStudy();
    const shoulder = document.joints[0];
    const elbow = document.joints[1];
    expect(shoulder.type).toBe("revolute");
    expect(elbow.type).toBe("revolute");
    if (shoulder.type !== "revolute" || elbow.type !== "revolute") return;
    expect(shoulder.limits).toEqual([-90, 90]);
    expect(elbow.limits).toEqual([-120, 120]);
    expect(document.instances.some((item) => item.id === shoulder.childInstanceId)).toBe(true);
    expect(document.instances.some((item) => item.id === elbow.parentInstanceId)).toBe(true);
    expect(document.drivers.map((driver) => driver.name)).toEqual(["shoulder_angle", "elbow_angle"]);
  });
});
