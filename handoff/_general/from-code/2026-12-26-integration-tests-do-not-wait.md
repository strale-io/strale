# Two integration tests no longer wait in real time

The monitors trial week paced itself below the per-key rate limit with real
sleeps, and the onboarding retry test waited out a real 45 s deadline. Together
they took 105 of the 238 seconds of the integration suite; now about 14. The
trial moves the limiter's clock and its own rows together, and the retry test
fires the 45 s timer at once and asserts that 45 s was asked for. No assertion
was removed except the upper bound on the wait, which the timer check replaces.
