---
title: "ECHO for robots: teaching an LLM policy to predict what its sensors will say next"
date: 2026-11-25T00:00:00+00:00
description: "Adapting ECHO, GRPO plus a loss on predicting what the environment says back, to a simulated robot arm that only sees its sensors"
draft: true
topics:
  - rl
  - robotics
  - world-models
---

So lately I've been working on robotics environments where an LLM is the policy. When I do RL on those environments, the usual recipe is GRPO with a reward only for success. Even with reward shaping, that doesn't feel like the most efficient way to learn. A robot gathers a lot of useful information through its cameras and sensors on every single step, and plain RL throws almost all of it away. The only thing it learns from is whether the episode worked.

The [ECHO paper](https://arxiv.org/abs/2605.24517) makes the same point about terminal agents: everything the terminal prints back is a free learning signal. So I wondered, why not do ECHO in robotics too? In this post I adapt the ECHO idea to a robotics environment and let the policy learn from what its sensors report during RL.

## What ECHO is

ECHO keeps the normal GRPO loss on the tokens the model writes (its actions) and adds a cross-entropy loss on the tokens the environment writes back (its observations). The model gets graded on its decisions and also has to predict what happens next. Both losses come out of the same forward pass, so it costs basically nothing extra.

The paper's argument is that this gives the policy a world model for free. On TerminalBench-2.0 it roughly doubles GRPO's pass@1 at 8B and 14B.

## Adapting ECHO to robotics

I used FetchPush from Gymnasium Robotics: a Fetch arm has to push a block to a goal on a table. I wanted the agent to use only sensors, no images, so every step the model gets a JSON line with the gripper position, the object position, the object velocity and the goal. It answers with one move, `[dx, dy, dz]`, and the arm moves 5 cm times that vector. The model has 50 moves.

The policy is Qwen3.5-9B with a LoRA adapter, with thinking turned off so it just acts. ECHO's prediction loss goes on the observation turns, and the policy gradient goes on the action turns:

![Which tokens train on what](/echo-robotics/1-token-losses.svg)

The first observation is only context, because nothing caused it. Every later observation is the consequence of the model's last move, and that's what ECHO asks it to predict.

## SFT

A 9B model doesn't know how to push a block from coordinates alone, so I start from a small SFT. A scripted controller generated 118 successful demonstrations, and I behavior-cloned them for 60 steps. That gets the policy to about 9 of 32 held-out episodes. That's not great, but it's enough for RL to have some successes to learn from.

## RL

Then 20 steps of GRPO from the SFT checkpoint: 2 tasks per step, 4 rollouts each, reward 1 for success and 0 otherwise. GRPO went from 9 to 12 out of 32.

## RL + ECHO

Same setup, plus ECHO's prediction loss on the observation tokens at weight 0.05, the paper's value.

The first thing to check is whether ECHO actually learns the dynamics. It does. I teacher-forced all three checkpoints on 30 held-out expert trajectories and measured how well each predicts the observations:

![ECHO learns the dynamics](/echo-robotics/2-prediction.svg)

ECHO's loss is lower on every one of the 30 trajectories, about 9% lower on the coordinates that actually changed. GRPO alone doesn't move this number at all, so the improvement really comes from the ECHO loss.

## vs

So does a better world model mean better control? Not here:

![With full state in view, ECHO doesn't help control](/echo-robotics/4-full-observation-control.svg)

At first this looked like ECHO hurt: 9 → 6, while GRPO went 9 → 12. When I dug into it, part of that was the training setup, not ECHO. In prime-rl, GRPO throws away groups where all four rollouts got the same reward and samples new ones. With ECHO on, those groups still have a prediction loss, so they stay in the batch:

![Same config, different RL signal](/echo-robotics/3-rl-signal.svg)

So in my run, GRPO learned from 40 out of 40 groups, and GRPO + ECHO from only 23 out of 40. When I gave both arms the same RL signal, ECHO's drop went away (8 → 9), but it still didn't beat GRPO. One run per arm and 32 episodes means a difference of 2 or 3 is noise anyway.

Looking back, this isn't surprising. In FetchPush the observation already contains the full state, and the physics is simple: push the block and it moves. There's nothing hidden for a world model to figure out.

## Making the world model matter

So I changed the task so that predicting the dynamics actually matters:

- Every episode gets a random friction (0.1–1.0) and mass (0.5–4 kg) for the block, and the policy never sees them.
- Success now means the block has to stop on the goal, not just pass through it.

The same push can now leave the block anywhere from a few millimetres to 25 cm past where the gripper stopped:

![Hide friction and mass, and the task needs a world model](/echo-robotics/5-hidden-dynamics.svg)

To check that the task really rewards understanding the dynamics, I compared two scripted controllers:

- One assumes fixed dynamics. It solves 11% of the slippery cases.
- The other watches how fast the block decelerates after a push and releases earlier when it's slippery. It solves 64% of the slippery cases.

That second controller only uses information that's in the observations, which is exactly what ECHO trains the model to predict.

I also hit a wall here worth mentioning. My first teacher cheated: it simulated ahead with the true friction to decide when to let go. The student can't see friction, so it couldn't imitate that, and it went 0 for 8. Switching to the controller that adapts from observations fixed it: the SFT policy now solves about 10 of 32.

## Results on hidden dynamics

TODO: fill in after the pre-registered runs finish (`preregistration.json`).

- Calibration: GRPO at learning rate 5e-5, 64 held-out episodes, SFT baseline vs after 20 steps.
- Main comparison: 3 training seeds per arm, GRPO vs GRPO + ECHO. Both arms skip GRPO's group refill, so they train on the same groups, as in the paper. Report the ECHO − GRPO difference with a 95% bootstrap interval.

## What I learned

- ECHO really does learn the dynamics, cheaply, and you can measure it directly.
- A better world model doesn't automatically mean better control. When the state is fully observed there's nothing for it to add.
- Check what your RL framework does with groups that have no reward signal before comparing ECHO against GRPO. Otherwise you're not comparing what you think you're comparing.
- TODO: the hidden-dynamics result.
