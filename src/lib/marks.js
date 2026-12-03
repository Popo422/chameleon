/** Board marks for the end of a round: secret in green, a wrong guess in red. */
export function revealMarks(secret, guess) {
  const marks = {};
  if (guess) marks[`${guess.row}-${guess.col}`] = 'wrong';
  if (secret) marks[`${secret.row}-${secret.col}`] = 'secret';
  return marks;
}
