import { describe, expect, it } from "vitest";
import { checkEmail, checkPassword, checkRepeat, passwordStrength, signUpProblem } from "../src/lib/account-validation";

describe("account validation", () => {
  it("accepts normal addresses and rejects malformed ones", () => {
    expect(checkEmail(" a.b+c@mail.example.com ")).toBeNull();
    for (const bad of ["", "abc", "a@b", "a@@b.com", "a b@c.com", "a@.com"]) expect(checkEmail(bad)).not.toBeNull();
  });

  it("requires a minimum length and a matching repeat", () => {
    expect(checkPassword("short")).toMatch(/at least 8/);
    expect(checkPassword("longenough")).toBeNull();
    expect(checkRepeat("abc12345", "abc12346")).toMatch(/different/);
    expect(checkRepeat("abc12345", "abc12345")).toBeNull();
    expect(checkRepeat("abc12345", "")).toMatch(/again/);
  });

  it("rates strength by length and variety", () => {
    expect(passwordStrength("abc").label).toBe("Too short");
    expect(passwordStrength("aaaaaaaa").label).toBe("Weak");
    expect(passwordStrength("abcdefgh").label).toBe("Weak");
    expect(passwordStrength("abcd1234").label).toBe("OK");
    expect(passwordStrength("Abcdef12!x").label).toBe("Strong");
    expect(passwordStrength("correct horse battery").label).toBe("Strong");
  });

  it("reports the first problem of the form", () => {
    expect(signUpProblem("x", "abcd1234", "abcd1234")).toMatch(/e-mail/);
    expect(signUpProblem("a@b.co", "abcd1234", "nope")).toMatch(/different/);
    expect(signUpProblem("a@b.co", "abcd1234", "abcd1234")).toBeNull();
  });
});
