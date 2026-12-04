export function getPasswordRequirements(password: string) {
  return [
    { label: "At least 8 characters", met: Array.from(password).length >= 8 },
    { label: "A capital letter", met: /\p{Lu}/u.test(password) },
    { label: "A number", met: /\p{N}/u.test(password) },
    { label: "A symbol", met: /[^\p{L}\p{N}\s]/u.test(password) },
  ];
}
