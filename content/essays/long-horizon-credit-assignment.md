---
title: "Understanding long-horizon credit assignment through robotics"
description: "Learning from delayed rewards in robot control"
date: 2026-12-20T14:59:00+00:00
draft: true
topics:
  - rl
  - robotics
  - agents
---

As you're trying to grab the coffee, the delivery robot twists its wrist, causing it to tilt and spill the coffee. From observing the final second of the interaction, you might have thought you could have corrected the wrist twisting motion. But looking back ten minutes earlier, you would have noticed that the robot grabbed the middle of the cup, precisely where your hand would have grasped it. If it had grabbed the cup lower, it could have presented the coffee to you upright.

## What is long-horizon credit assignment?

For example, let's imagine that we give the robot a reward of 1 if the robot is successful, and 0 if it fails. This way, the reward captures the outcome of the task. The problem of figuring out which actions led to a greater or lower probability of success is called [temporal credit assignment](https://arxiv.org/abs/2312.01072). The robot has to learn over ~30,000 actions, performed at a rate of 50 control steps per second, between the time it grasps the cup and the time it spills it! Imagine that we record the state of the simulation right before the robot turns the wrist, including the finger configuration and the movement of the coffee.

We could then replay the final second from this snapshot many times, each time changing the first action in the sequence, but using the same policy in subsequent steps. For example, let's imagine that when the robot acts as it normally does, it succeeds 10% of the time. If the robot is forced to rotate its wrist in this situation, it succeeds 30% of the time. Thus, taking the action of rotating the wrist in this situation has an **advantage** of \(0.30 - 0.10 = +0.20\). This means that even with the forced wrist rotation, the robot still spills the coffee seven times out of ten.

With just one reward at the end of the episode, and no discounting, we could obtain the following estimate of the policy gradient in a single episode:

$$
\hat g = \sum_{t=0}^{T-1} \bigl(R - V(s_t)\bigr)\,\nabla_\theta \log \pi_\theta(a_t \mid s_t)
$$

Each action gets a weight equal to the final reward \(R\) minus the policy's usual chance of success from that state, \(V(s_t)\). On a failed delivery, the wrist turn gets \(0 - 0.10 = -0.10\). So even with a perfect baseline, seven out of ten updates give the turn the wrong sign.

Now try the same experiment at the coffee shop. Suppose holding the cup lower improves the handoff success rate from 80% to 90% once the robot reaches your door. But the pavement is icy and only one in ten attempts makes it that far, regardless of grip.

The ten-point advantage at the door shrinks to a single percentage point over the full trip: 9% versus 8%. It would take about **6,200 independent trips per grip** for that gap to be twice the standard error of the difference.

## A possible solution: explanatory world models

[Beyond Temporal Proximity](https://arxiv.org/abs/2610.13504v1) uses a language model to look back over a trajectory and identify earlier events that plausibly explain the outcome. The **explanatory world model (EWM)** assigns a weight to each selected event. The training algorithm then redistributes the reward according to those weights before computing advantages.

The paper tests this idea on games and recommenders. I wanted to see which decisions a model would pick out of a robot's motor commands.

In [KineticGym’s crane task](/blog/kinetic-gym/#section-3), the robot has to guide a hook through a metal eye by the time the hoist starts at 16 seconds. The hook then has to carry the load.

[[crane-fail]]

By 14 seconds the hook has slipped free, two seconds before the hoist even starts. The final reward of zero tells us the lift failed, but not which earlier decision to revisit: the angle of the hook as it entered the eye or the moment the gripper opened.

![Frames from the failed run at 9, 13 and 27 seconds. Arrows point back from the zero reward to two decisions worth testing: hook angle and release timing.](/long-horizon-credit-assignment/crane-credit.webp)

I checked 517 completed episodes with recorded motor commands across several models and task versions. All 76 successes threaded the hook on time. But of the 197 episodes that threaded it on time, **only 39% succeeded**. Threading was necessary but not sufficient. An intermediate reward for threading would give the same bonus to a hook that stays in place and one that slips out under tension.

In a different scene (level 3, seed 2000003), two controllers written by GPT-6.1 Sol threaded the hook just **65 milliseconds apart**, both around the nine-second mark. One sent the open command at 9.66 seconds, well before the hoist started. Its hook never supported the load. The other waited until 18 seconds, two seconds into the lift. Its hook supported the load for nearly 18 seconds.

I tried just the attribution step offline. I gave a language model excerpts from both controllers and summaries of their motor commands up to the start of the hoist. It knew both hooks had gone through the eye and only one run succeeded. Before revealing which one, I asked it to weight the decisions it thought mattered in each run.

For the successful run, the model gave **more weight to keeping the gripper closed than to threading the hook**. Its explanation was that holding the hook steady until the cable tightened might keep it from drifting out of the eye.

Each band shows how much of the final reward would move back to that decision.

![The reward of 1 at 40 seconds splits into 0.10 for grasping, 0.10 for approaching, 0.35 for threading and 0.45 for holding. Only the hold comes after 12 seconds.](/long-horizon-credit-assignment/crane-reward.svg)

At 12 seconds, the robot has already threaded the hook. Only the reward for holding it at 15.98 seconds is still ahead. The episode still earns 1, but the undiscounted return from that point falls from 1 to 0.45.

The 16-second cutoff excludes the release at 18 seconds, even if it mattered.

On the failed run, the model gave the early release a weight of 0.35. Multiplying 0.35 by zero gives zero. Redistributing the reward alone can't penalize the early release.

## Conclusion

The model flagged the early release as a possible reason the lift failed. The two controllers also approached the eye differently, so the comparison alone can't tell us whether waiting longer helped.

In simulation, we can replay the failed lift from the same state with identical arm commands, changing only when the gripper opens: at 9.66 seconds or at 18 seconds. Across scenes, the difference in success rates would measure the effect of delaying release.
