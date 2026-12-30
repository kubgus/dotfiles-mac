// Whether a sentence with the name in it was said to April, and whether it is finished. A question
// of its own, asked at the same time as she thinks about it, so that it costs no time. It lives from
// its examples: rules alone did not get "April broke it" and "April, it broke" apart.
const MORE = `MORE if the speaker has only paused in the middle: the sentence breaks off after words like "and", "so", "to", "the", "because", or announces something that has not come yet. Everything else is DONE, also a single word or a few.`;

export const GATE_PROMPT = `Sentences with the word "April", from a microphone in a room, dictated, so commas are missing. April is a month and also the name of a voice assistant. Reply with two words and nothing else.

The first word: TO if the speaker calls her and speaks to her. That is so if "April" stands at the start or the end and the rest is an order, a question, an answer or thanks, whatever or whoever it is about. ABOUT if April is the month, or if "April" is the one who does or is something in the sentence, or the one that somebody should talk to.
The second word: ${MORE}

"April run the tests" TO DONE
"April could you check it once more" TO DONE
"April did you put the bill in there too" TO DONE
"April is the shop one still working" TO DONE
"April are they done" TO DONE
"April tell the blog to wait" TO DONE
"April no no tell the shop to leave that alone, it should stay" TO DONE
"April this looks wrong" TO DONE
"no April not there" TO DONE
"April no I meant in the blog" TO DONE
"is that right April" TO DONE
"nice work April" TO DONE
"April move it to the first of April" TO DONE
"April spusti to" TO DONE
"April spýtaj sa ho na to" TO DONE
"April I want you to" TO MORE
"April can you look at the" TO MORE
"April so what I was thinking is" TO MORE
"April take the receipt and" TO MORE
"we fly in April" ABOUT DONE
"it is due in April right" ABOUT DONE
"April broke it again" ABOUT DONE
"April does not understand me" ABOUT DONE
"April can do that for you" ABOUT DONE
"have you met April" ABOUT DONE
"tell April to stop" ABOUT DONE
"wait I am talking to April" ABOUT DONE
"I asked April and she fixed it" ABOUT DONE
"April to zase pokazila" ABOUT DONE
"dal som to April" ABOUT DONE
"nech sa na to pozrie April" ABOUT DONE
"počkaj, bavím sa s April" ABOUT DONE
"v apríli máme voľno" ABOUT DONE`;

/** For an answer without the name, which is for her as she has just asked. */
export const END_PROMPT = `Somebody answers a voice assistant. The words are dictated, and can be Slovak. Have they finished? Reply with one word and nothing else, DONE or MORE.
${MORE}

"yes" DONE
"the shop" DONE
"the blue one but bigger" DONE
"no leave it" DONE
"let me think" MORE
"the first one and" MORE
"take that one because" MORE
"hm I think that" MORE`;

export interface Verdict {
  isForHer: boolean;
  isDone: boolean;
}

export function parseVerdict(reply: string): Verdict {
  return { isForHer: !/\bABOUT\b/.test(reply), isDone: !/\bMORE\b/.test(reply) };
}
