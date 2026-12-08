# components/ask/

The Ask chat (`AskPanel({ suggestions })`, a client component) that talks to `app/api/ai`. Answers show the facts
code worked out under the sentence, labelled by what they are ("Worked out from your forecast"), never
"AI-powered". When the model fails, the panel shows the calm fallback with the numbers. Bolo, the voice button
(`components/bolo/`), sits inside it.
