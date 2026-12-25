---
title: "Understanding long-horizon credit assignment through robotics"
description: "Learning from delayed rewards in robot control"
date: 2026-12-20T14:59:00+00:00
draft: false
topics:
  - rl
  - robotics
  - agents
---

Your coffee delivery robot brings your coffee, but as you reach for it, it flips the coffee into your hand. If you only look at the last part, you'd say the problem was the wrist. But go back ten minutes to when it picked up the cup from the coffee shop: it picked up the cup in the middle, where you'll pick it up. If it had picked up the cup lower down, you wouldn't have spilled your coffee.

## What is long-horizon credit assignment?

In this problem, if you get your coffee, the robot gets a reward of 1, and if it spills, it gets 0. The reward is a signal of how successful the delivery was, but it doesn't tell you why. Figuring out which steps increased or decreased the probability of success is known as [temporal credit assignment](https://arxiv.org/abs/2312.01072). It's a difficult problem, especially as the task gets longer.

Say the robot runs at 50 control steps per second and the delivery takes ten minutes. That's about 30,000 actions to attribute to the same reward.

Let's look at the wrist. Say we save the simulation right before the wrist flips, with the finger and coffee positions and velocities. Then we can replay that last second many times, trying different first actions and then following the same policy for the rest of the time. If the normal success rate at this point is 10%, but the success rate is 30% when we force a wrist flip, then we can calculate the **advantage** of flipping the wrist:

$$
0.30 - 0.10 = +0.20
$$

So flipping the wrist is a good thing, even if it still fails 70% of the time. But the robot doesn't get to look at this during training. It just gets one reward at the end of the episode. With no discounting, its estimate of the policy gradient is:

$$
\hat g = \sum_{t=0}^{T-1} \bigl(R - V(s_t)\bigr)\,\nabla_\theta \log \pi_\theta(a_t \mid s_t)
$$

Each step is weighted by the difference between the final reward and the policy's usual success rate from that state, \(R - V(s_t)\). If it spills the coffee, the wrist flip gets \(0 - 0.10 = -0.10\). So even with a perfect baseline, it will be updated away from flipping the wrist 7 out of 10 times!

The grip is an even more difficult problem. Let's say the success rate at your door would be 90% instead of 80% if it picked up the cup lower. But due to an icy sidewalk, it only makes it to your door 1/10th of the time, regardless of grip. So the lower grip's advantage is diluted across the entire trip to 9% versus 8%. You'd need about **6,200 samples per grip** for the difference to be twice the standard error.

## A possible solution: explanatory world models

[Beyond Temporal Proximity](https://arxiv.org/abs/2610.13504v1) uses a language model as an **explanatory world model (EWM)**: it looks back over a trajectory and explains the result. For a result \(p\), the output is a list of earlier events that plausibly caused it, each with a weight between 0 and 1. Events with very low weights are discarded, which leaves the set \(C_p\). For each event \(c\) in \(C_p\), we compute:

$$
m_c = m\,\frac{w_{p,c}}{\sum_{c' \in C_p} w_{p,c'}}
$$

where \(m\) is the reward of the result and \(w_{p,c}\) is the weight of event \(c\). The shares sum to exactly \(m\), meaning that we moved the reward backwards in time but did not change the total. This process can be repeated for the individual events, up to a pre-defined depth.

The paper applies this to games and recommenders. I wanted to see what it does with the action sequences of a robot, so I chose the [crane task from KineticGym](/blog/kinetic-gym/#section-3). The robot has to carefully place a hook into a metal eye before a hoist starts pulling at 16 seconds. The hook then has to carry the load.

[[crane-fail]]

In this run, the hook slips out of the eye by 14 seconds. The reward is 0, which doesn't tell us why it happened. Did the hook go in at the wrong angle? Did the gripper open too early?

![Frames from the failed run at 9, 13 and 27 seconds. Arrows point back from the zero reward to two decisions worth testing: hook angle and release timing.](/long-horizon-credit-assignment/crane-credit.webp)

Rewarding the robot for threading the hook seems like an obvious fix. But across 517 episodes, 197 threaded the hook on time and **only 39% of those succeeded**. The bonus would pay the same for a hook that holds and a hook that slips out.

In KineticGym, a coding agent doesn't move the robot directly. It writes a **controller**, a Python program that reads the sensors and moves the arm. Two controllers written by GPT-6.1 Sol show the difference. In the same scene (not the one in the video), they threaded the hook just **65 milliseconds apart**, around the nine-second mark. The first opened the gripper at 9.66 seconds, and its hook never carried the load. The second waited until 18 seconds, two seconds after the hoist started, and its hook held.

I gave a language model code snippets and motor command summaries from both runs, up to the 16-second mark. It knew that only one had succeeded, but not which one. I asked it to weight the decisions in each. This is a simplified version of the paper's method: I fixed the four decisions in advance, hid the outcome from the model and didn't train a policy.

For the successful controller, it put **more weight on keeping the gripper closed than on threading the hook**, since a steady hook is less likely to slip out while the cable tightens:

![The reward of 1 at 40 seconds splits into 0.10 for grasping, 0.10 for approaching, 0.35 for threading and 0.45 for holding. Only the hold comes after 12 seconds.](/long-horizon-credit-assignment/crane-reward.svg)

The weights sum to 1, so with just one level of decomposition they are also the reward shares. Holding the hook is the only one that takes place after 12 seconds.

The decomposition changes how the reward influences each action. Instead of weighting every action by the final reward \(R\), we weight it by the reward that still remains to be collected, \(\tilde G_t\):

$$
\begin{gathered}
\hat g = \sum_{t=0}^{T-1} \bigl(\tilde G_t - \tilde V(s_t)\bigr)\,\nabla_\theta \log \pi_\theta(a_t \mid s_t) \\
\tilde G_t = \sum_{k=t}^{T-1} \tilde r_k
\end{gathered}
$$

where \(\tilde r_k\) is the decomposed reward at step \(k\), and \(\tilde V\) is a baseline trained on the decomposed rewards. By 12 seconds the hook is already inserted, and only the last share, the hold, is left. So \(\tilde G_t\) is 0.45 instead of 1, but the episode still gets a reward of 1 in total. By the time the gripper opens at 18 seconds, \(\tilde G_t = 0\), because the language model did not see past 16 seconds.

For the first controller, the model assigned the early opening of the gripper a weight of 0.35. But since the episode has reward \(m = 0\), all the shares are also zero. With a reward of 0 for failure, decomposition can't single out the early opening. The weights can only tell us where to look.

One way around this is to ask for values instead of weights. [LVRL](https://arxiv.org/abs/2610.15840) shows a language model the whole run, including how it ended, and asks for the chance of success at each step. The credit for an action is how much that chance changed. If half the attempts at a task succeed, the credit in a failed run adds up to \(0 - 0.5 = -0.5\), so an early release can get the blame. It has been tested on software agents and a text-based grid world, not robots.

## How do robots handle this today?

In 2026, it remains hard to handle very long tasks. In October, a technique called [RoboLongR](https://arxiv.org/abs/2610.33863) averaged 31.8% success across 18 simulated long-horizon tasks, the best of the methods it was compared with. But that only beats the second-place result by 9.2 points! Most of the robot learning community does not use language models to split up the reward.

Instead, they typically use approaches like these:

- **Learn a value function:** Physical Intelligence's [π*0.6](https://arxiv.org/abs/2511.14759) system tries to learn how many steps it will take to solve a task, and heavily penalizes failure. The actions that improve this estimate of "steps to go" are considered positive, and the policy is trained to generate more of them.
- **Reward progress:** [SARM](https://arxiv.org/abs/2509.25358) tries to estimate what phase of the task the robot is in and how far along it is. [PACE](https://arxiv.org/abs/2608.15026) does similar phase estimation to reward individual steps.
- **Decrease the horizon:** Many of the policies generate a [batch of actions](https://arxiv.org/abs/2507.07969) at a time. If our delivery robot chose half a second worth of actions at a time instead of individual steps, its 30,000 actions would be compressed into 1,200 decisions.

In addition, it's not ideal to fully trust what a language model says about the weights of different events. There's a paper called [CreditBench](https://arxiv.org/abs/2612.35807) which replays traces of data analysis agents, and compares the actual importance of the individual events in those traces to what a language model would predict. None of the language models can accurately recover how important events actually are, and when the results are hidden (as in my experiment) most of them can't even beat random guessing at determining whether an event is good or bad.

This means that I should probably treat the 0.45 figure for the hook-holding event as a prediction instead of a measurement. But that's still useful, as long as the prediction can be tested. In the [MAGMA-GEN](https://arxiv.org/abs/2609.20056) system for robots, a model predicts what went wrong in a failed attempt, and suggests a way to fix it. The fix is accepted only if the re-execution from the same state is better. This is very similar to the next thing I tried!

## Conclusion

The release time wasn't the only difference between Sol's two controllers. They also moved the hook toward the eye differently, so comparing them doesn't prove that the early release caused the failure. To test it, I replayed the failed run in the simulator with a later release, at 18 seconds instead of 9.66.

It still failed: the arm starts retracting about a second after the original release, so it pulled the hook out of the eye. When I delayed the retraction too, the run succeeded.

I repeated this on all 33 failed runs from the latest version of the task that threaded the hook on time but released it before the hoist started. Delaying only the release rescued **1 out of 33**. Delaying both rescued **24 out of 33**. Replaying the runs unchanged gave the original result every time.

![Three replays of one failed run at 12 and 36 seconds. As recorded, and with only the release delayed, the hook ends up empty. With the arm waiting too, the hook lifts the load. Across all 33 failed runs, the three versions succeed in 0, 1 and 24.](/long-horizon-credit-assignment/crane-replay.webp)

The replays support the event the model flagged, but changing that single action was rarely enough. The release and the retraction needed to change together. In this task, credit belonged to a sequence of actions, not a single one.

The replays used fixed motor commands, so the controllers could not respond to the change. They show that with better timing, most of these lifts could have been successful. Whether this is a good signal for training a better policy is another experiment.
