import type { ComponentType } from "react";
import { Attention, Bpe, Diffusion, Ppo, type DemoProps } from "./demos";
import { Backprop } from "./Backprop";

export interface Quiz { q: string; options: string[]; answer: number; why: string }
export interface Lesson { id: string; title: string; idea: string; Demo: ComponentType<DemoProps>; guess: Quiz; check: Quiz; hints: string[]; math?: string }

export const LESSONS: Lesson[] = [
  { id: "backprop", title: "Backpropagation", idea: "Send the error backwards so every weight learns its share of the blame.", Demo: Backprop,
    guess: { q: "Where will the learning signal be weakest?", options: ["Near the input", "Near the output"], answer: 0, why: "Each tanh layer the error crosses tends to shrink it." },
    check: { q: "What does backprop compute?", options: ["The best weights in one go", "How the loss changes with each weight", "New training data"], answer: 1, why: "It gives gradients. The optimizer then takes the step." },
    hints: ["Your goal is XOR: pick that data set.", "Keep Adam selected and press train. Watch the loss.", "XOR, Adam, learning rate about 0.05. Press reset if it stalls."] },
  { id: "bpe", title: "Tokenization", idea: "Models read chunks, built by gluing together the pairs that appear most.", Demo: Bpe,
    guess: { q: "In “low lower lowest”, what gets merged into one token first?", options: ["Whole sentences", "A frequent pair of letters", "Every vowel"], answer: 1, why: "BPE only ever merges one adjacent pair at a time." },
    check: { q: "Why can a model struggle to count letters in a word?", options: ["It sees tokens, not letters", "It cannot count at all", "Words are too long"], answer: 0, why: "Once letters are glued into a token, they are not seen one by one." },
    hints: ["The button always picks the most common pair.", "Watch the token count drop after each merge.", "Three merges are enough."], math: "pair* = argmax count(a, b)\nvocab += a + b" },
  { id: "attention", title: "Attention and transformers", idea: "Each word asks a question, and listens most to the words that answer it.", Demo: Attention,
    guess: { q: "In “The cat sat because it was tired”, what should “it” look at?", options: ["sat", "cat", "because"], answer: 1, why: "“it” refers to the cat." },
    check: { q: "What turns scores into attention weights?", options: ["Softmax", "Sorting", "Averaging all words"], answer: 0, why: "Softmax makes them positive and sum to 1." },
    hints: ["A cat is a living thing, not an action.", "Raise the living-thing slider and lower the action one.", "Try living thing 2, action −1."], math: "score = q · k / √d\nweights = softmax(score)\noutput = Σ weights × value" },
  { id: "diffusion", title: "Diffusion models", idea: "Learn to remove a little noise, then repeat until a picture appears.", Demo: Diffusion,
    guess: { q: "If you remove all the noise in one giant step, what do you get?", options: ["A perfect ring", "A blob near the average", "The same static"], answer: 1, why: "From pure noise, the best single guess is the average of everything." },
    check: { q: "What is a real diffusion model trained to predict?", options: ["The noise that was added", "The next word", "A class label"], answer: 0, why: "Predicting the noise tells it how to step back. Here exact math stands in for that network." },
    hints: ["One step is a single leap. Try more.", "Move the steps slider up and generate again.", "Around 20 steps works well."], math: "x_t = √ā · x₀ + √(1−ā) · ε\nrepeat: guess x₀, step to a lower t" },
  { id: "ppo", title: "Policy gradients and PPO", idea: "Do more of what beat the average, but never change too much at once.", Demo: Ppo,
    guess: { q: "With a huge learning rate and no clipping, what is the risk?", options: ["It learns nothing ever", "It locks onto a bad choice after a lucky streak", "Payouts change"], answer: 1, why: "One big update can nearly stop it from trying the others." },
    check: { q: "What does PPO’s clip do?", options: ["Removes bad rewards", "Limits how far one update moves the policy", "Speeds up the game"], answer: 1, why: "Once the probability ratio leaves the safe range, that sample stops pushing." },
    hints: ["Keep clipping on for your first try.", "Press the train button many times. Luck matters.", "Rate 0.5 with clipping. If it favors A or B for long, reset."], math: "r = π_new(a) / π_old(a)\nL = min(r·A, clip(r, 0.8, 1.2)·A)" },
];
