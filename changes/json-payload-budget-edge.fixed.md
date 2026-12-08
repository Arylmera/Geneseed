- **A sub-agent and an Antigravity session no longer start with no rules at all at the budget
  edge.** Their context travels as one JSON line, which escaping makes longer than its text. When
  the line ran a few characters over, each retry shrank the budget by about that much, while a cut
  moves a whole line. So six retries changed nothing and the hook printed nothing, the user's rules
  included. Rules full of quotes and backslashes hit it at many sizes. The retry now doubles its
  step while the text stays the same, so the project's rules arrive whole and the shared tail is
  cut.
