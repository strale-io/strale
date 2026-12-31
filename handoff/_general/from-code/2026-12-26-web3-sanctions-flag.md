# Web3 Assurance raises the sanctions flag on a sanctions hit

`sanctions-check` answers `is_sanctioned`; the Web3 Assurance verdict read
`is_match` and `matched`, so a listed counterparty raised no flag and could be
rated "proceed". The verdict and the explanation chain now read the fields the
check returns, and a test runs the real check (vendor answer stubbed) into the
verdict. The endpoint stays off (`WEB3_ASSURANCE_ENABLED` unset).
