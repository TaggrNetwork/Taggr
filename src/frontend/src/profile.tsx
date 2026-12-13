import * as React from "react";
import {
    timeAgo,
    NotFound,
    ToggleButton,
    commaSeparated,
    confirmPopUp,
    promptPopUp,
    Loading,
    HeadBar,
    bigScreen,
    tokenBalance,
    FlagButton,
    ReportBanner,
    ShareButton,
    ButtonWithLoading,
    popUp,
    RealmList,
    noiseControlBanner,
    setTitle,
    handleError,
    domain,
    tagList,
    TabBar,
    CopyToClipboard,
} from "./common";
import { Content } from "./content";
import { Journal, Clipboard, ClipboardCheck } from "./icons";
import { PostFeed } from "./post_feed";
import { PostId, User, UserId } from "./types";
import { UserLink, UserList } from "./user_resolve";

export const linksError = (raw: string): string | null => {
    for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const idx = trimmed.indexOf(": ");
        if (idx === -1) return `Missing ": " separator in: "${trimmed}"`;
        const label = trimmed.slice(0, idx).trim();
        const url = trimmed.slice(idx + 2).trim();
        if (!label) return "Label cannot be empty";
        if (label.length > 50) return `Label too long (max 50): "${label}"`;
        if (!url.startsWith("https://"))
            return `URL must start with https://: "${url}"`;
    }
    return null;
};

export const parseLinks = (
    settings: { [key: string]: string } | undefined,
): { label: string; url: string }[] => {
    if (!settings?.links) return [];
    return settings.links
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.includes(": "))
        .map((l) => {
            const idx = l.indexOf(": ");
            return {
                label: l.slice(0, idx).trim(),
                url: l.slice(idx + 2).trim(),
            };
        })
        .filter((l) => l.label && l.url.startsWith("https://"));
};

export const UserLinks = ({
    links,
    centered,
    prefix,
}: {
    links: { label: string; url: string }[];
    centered?: boolean;
    prefix?: string;
}) => {
    if (links.length === 0) return null;
    return (
        <div
            style={{
                flexWrap: "wrap",
                display: "flex",
                gap: "0.25rem",
                justifyContent: centered ? "center" : undefined,
            }}
        >
            {prefix && <span>{prefix}</span>}
            {links.map((link, i) => (
                <React.Fragment key={i}>
                    {i > 0 && <span>&middot;</span>}
                    <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {link.label}
                    </a>
                </React.Fragment>
            ))}
        </div>
    );
};

export const Profile = ({ handle }: { handle: string }) => {
    const [status, setStatus] = React.useState(0);
    const [profile, setProfile] = React.useState({} as User);
    const [tab, setTab] = React.useState("Last");

    const updateState = async () => {
        const profile = await window.api.query<User>("user", domain(), [
            handle,
        ]);
        if (!profile) {
            setStatus(-1);
            return;
        }
        setStatus(1);
        setProfile(profile);
        setTitle(`${profile.name}'s profile`);
    };

    React.useEffect(() => {
        if (status == 0) {
            updateState();
            return;
        }
        let { id, name }: { id: number; name: string } = profile;
        const user_id = parseInt(handle);
        const lhs = isNaN(user_id) ? name : id;
        if (handle != lhs) updateState();
    }, [handle]);

    switch (status) {
        case 0:
            return <Loading />;
        case -1:
            return <NotFound />;
    }
    const user = window.user;
    const showReport =
        profile.report && !profile.report.closed && user && user.stalwart;

    const title = (
        <TabBar
            tabs={["Last", "Tags", "Rewarded"]}
            activeTab={tab}
            onTabChange={setTab}
        />
    );

    return (
        <>
            <HeadBar
                title={profile.name}
                button1={
                    <button
                        className="medium_text"
                        title={`${profile.name}'s journal`}
                        onClick={() =>
                            (location.href = `/#/journal/${profile.name}`)
                        }
                    >
                        <Journal />
                    </button>
                }
                button2={<FollowButton id={profile.id} />}
                menu={true}
                burgerTestId="profile-burger-menu"
                content={
                    <div className="row_container">
                        <ShareButton
                            url={`user/${profile.name}`}
                            classNameArg="max_width_col"
                            text={true}
                        />
                        <>
                            {user && user.id != profile.id && (
                                <>
                                    <FlagButton id={profile.id} text={true} />
                                    <ToggleButton
                                        offLabel="Block"
                                        onLabel="Unblock"
                                        classNameArg="max_width_col"
                                        currState={() =>
                                            user.blacklist.includes(profile.id)
                                        }
                                        toggler={async () => {
                                            const response =
                                                await window.api.call(
                                                    "toggle_blacklist",
                                                    profile.id,
                                                );
                                            if (handleError(response))
                                                return false;
                                            await window.reloadUser();
                                            return true;
                                        }}
                                    />
                                    <ToggleButton
                                        offLabel="Mute"
                                        onLabel="Unmute"
                                        classNameArg="max_width_col"
                                        currState={() =>
                                            user.filters.users.includes(
                                                profile.id,
                                            )
                                        }
                                        toggler={async () => {
                                            const response =
                                                await window.api.call(
                                                    "toggle_filter",
                                                    "user",
                                                    profile.id.toString(),
                                                );
                                            if (handleError(response))
                                                return false;
                                            await window.reloadUser();
                                            return true;
                                        }}
                                    />
                                    <ButtonWithLoading
                                        label="Send credits"
                                        classNameArg="max_width_col"
                                        onClick={async () => {
                                            const amount = parseInt(
                                                (await promptPopUp(
                                                    `Enter the amount (fee: 1 credit)`,
                                                )) || "",
                                            );
                                            if (!amount || amount < 0) return;
                                            if (
                                                !(await confirmPopUp(
                                                    `You are transferring ${amount} credits to @${profile.name}`,
                                                ))
                                            )
                                                return;
                                            let result =
                                                await window.api.call<any>(
                                                    "transfer_credits",
                                                    profile.id,
                                                    amount,
                                                );
                                            if (handleError(result)) return;
                                            window.reloadUser();
                                            await updateState();
                                        }}
                                    />
                                </>
                            )}
                        </>
                    </div>
                }
            />
            {showReport && profile.report && (
                <ReportBanner id={profile.id} reportArg={profile.report} />
            )}
            <UserInfo profile={profile} />
            {profile.deactivated ? (
                <div className="text_centered vertically_spaced">
                    This account is deactivated.
                </div>
            ) : (
                <PostFeed
                    title={title}
                    useList={true}
                    feedLoader={async (page: number, offset: PostId) => {
                        if (status != 1) return null;
                        if (tab == "Tags")
                            return await window.api.query(
                                "user_tags",
                                domain(),
                                profile.name,
                                page,
                                offset,
                            );
                        if (tab == "Rewarded")
                            return await window.api.query(
                                "rewarded_posts",
                                domain(),
                                profile.id.toString(),
                                page,
                                offset,
                            );
                        return await window.api.query(
                            "user_posts",
                            domain(),
                            profile.id.toString(),
                            page,
                            offset,
                        );
                    }}
                    heartbeat={profile.id + tab}
                />
            )}
        </>
    );
};

export const UserInfo = ({ profile }: { profile: User }) => {
    const placeholder = (label: number, content: any) => (
        <code
            className={label > 0 ? "clickable_color clickable" : ""}
            onClick={() => {
                if (label > 0) popUp(content);
            }}
        >
            {label}
        </code>
    );
    const accountingList = (
        <>
            <h2>Rewards and credits accounting</h2>
            <table className={`full_width ${bigScreen() ? "" : "small_text"}`}>
                <tbody>
                    {profile.accounting.map(
                        ([timestamp, type, delta, log], i) => (
                            <tr key={type + log + i}>
                                <td>{timeAgo(timestamp)}</td>
                                <td
                                    style={{
                                        color: delta > 0 ? "green" : "red",
                                    }}
                                    className="no_wrap"
                                >
                                    {delta > 0 ? "+" : ""}
                                    {delta}{" "}
                                    {type == "CRE" ? "credits" : "rewards"}
                                </td>
                                <td className="text_right">
                                    {<Content post={false} value={log} />}
                                </td>
                            </tr>
                        ),
                    )}
                </tbody>
            </table>
        </>
    );
    const links = parseLinks(profile.settings);

    return (
        <div className="spaced">
            {profile.previous_names.length > 0 && (
                <div className="bottom_spaced">
                    Also known as:{" "}
                    {commaSeparated(
                        profile.previous_names.map((handle) => <b>{handle}</b>),
                    )}
                </div>
            )}
            {profile.about ? (
                <div className="large_text">
                    <Content value={profile.about} />
                    <hr />
                </div>
            ) : (
                <br />
            )}
            {links.length > 0 && (
                <>
                    <UserLinks links={links} prefix={"Links:"} />
                    <hr />
                </>
            )}
            {profile.settings.pgp && (
                <>
                    <div className="bottom_spaced">
                        PGP Public Key{" "}
                        <CopyToClipboard
                            value={profile.settings.pgp}
                            pre={() => <Clipboard />}
                            post={() => <ClipboardCheck />}
                        />
                    </div>
                    <hr />
                </>
            )}
            {getLabels(profile)}
            {noiseControlBanner("user", profile.filters.noise, window.user)}
            {window.user && profile.blacklist.includes(window.user.id) && (
                <div className="banner vertically_spaced">
                    This user has blocked you
                </div>
            )}
            <div className="top_spaced dynamic_table">
                <div className="db_cell">
                    Tokens
                    <a
                        className="xx_large_text"
                        href={`#/transactions/${profile.principal}`}
                    >
                        {tokenBalance(profile.balance)}
                    </a>
                </div>
                {profile.cold_balance > 0 && (
                    <div className="db_cell">
                        Cold wallet
                        <a
                            className="xx_large_text"
                            href={`#/transactions/${profile.cold_wallet}`}
                        >
                            {tokenBalance(profile.cold_balance)}
                        </a>
                    </div>
                )}
                {profile.l1_locked > 0 && (
                    <div className="db_cell">
                        L1 stake
                        <code className="xx_large_text">
                            {tokenBalance(profile.l1_locked)} (
                            {Math.round(profile.l1_withdrawal_delay / 86400)}d)
                        </code>
                    </div>
                )}
                {(profile.mode == "Rewards" || profile.rewards < 0) && (
                    <div className="db_cell">
                        Rewards
                        <code className="accent">
                            {profile.rewards.toLocaleString()}
                        </code>
                    </div>
                )}
                <div className="db_cell">
                    Joined
                    <span>{`${timeAgo(profile.timestamp)}`}</span>
                </div>
                <div className="db_cell">
                    Last active
                    <span>{`${timeAgo(profile.last_activity, true)}`}</span>
                </div>
                <div className="db_cell">
                    Active weeks
                    <code>{profile.active_weeks.toLocaleString()}</code>
                </div>
                <div className="db_cell">
                    Posts
                    <code>{profile.num_posts.toLocaleString()}</code>
                </div>
                {profile.followees.length > 0 && (
                    <div className="db_cell">
                        Follows
                        {placeholder(
                            // we need to subtract 1 because every user follows themselves by default
                            profile.followees.length - 1,
                            <>
                                <h2>Follows</h2>
                                {followeeList(
                                    profile.followees.filter(
                                        (id) => id != profile.id,
                                    ),
                                )}
                            </>,
                        )}
                    </div>
                )}
                {profile.followers.length > 0 && (
                    <div className="db_cell">
                        Followers
                        {placeholder(
                            profile.followers.length,
                            <>
                                <h2>Followers</h2>
                                <UserList ids={profile.followers} />
                            </>,
                        )}
                    </div>
                )}
                {profile.feeds.length > 0 && (
                    <div className="db_cell">
                        Feeds
                        {placeholder(
                            profile.feeds.length,
                            tagList(profile.feeds),
                        )}
                    </div>
                )}
                {profile.realms.length > 0 && (
                    <div className="db_cell">
                        Joined realms
                        {placeholder(
                            profile.realms.length,
                            <RealmList
                                classNameArg="centered"
                                ids={profile.realms}
                            />,
                        )}
                    </div>
                )}
                {profile.controlled_realms.length > 0 && (
                    <div className="db_cell">
                        Controls realms
                        {placeholder(
                            profile.controlled_realms.length,
                            <RealmList
                                classNameArg="centered"
                                ids={profile.controlled_realms}
                            />,
                        )}
                    </div>
                )}
                {profile.accounting.length > 0 && (
                    <div className="db_cell">
                        Accounting
                        <code
                            className="clickable clickable_color"
                            onClick={() => popUp(accountingList)}
                        >
                            {profile.accounting.length}
                        </code>
                    </div>
                )}
                <div className="db_cell">
                    Credits
                    <code>{`${profile.cycles.toLocaleString()}`}</code>
                </div>
            </div>
        </div>
    );
};

export const getLabels = (profile: User) => {
    const labels = [];
    // Account created before end of 2022
    if (Number(profile.timestamp) < 1672500000000000000) {
        labels.push(["OG", "PaleVioletRed"]);
    }
    if (profile.stalwart) {
        labels.push(["Stalwart", "Salmon"]);
    }
    if (profile.active_weeks > 12) {
        labels.push(["Frequenter", "SlateBlue"]);
    }
    if (
        window.user &&
        profile.followees.includes(window.user.id) &&
        window.user.id != profile.id
    ) {
        labels.push(["Follows you", "SeaGreen"]);
    }
    if (
        secondsSince(profile.last_activity) / daySeconds >
        window.backendCache.config.voting_power_activity_weeks * 7
    ) {
        labels.push(["Inactive", "White"]);
    }

    if (labels.length == 0) return null;
    return (
        <div className="small_text">
            {labels.map(([text, color]) => (
                <span
                    key={text}
                    style={{
                        borderRadius: "3px",
                        padding: "0.2em",
                        color: "black",
                        background: color,
                        marginRight: "0.3em",
                    }}
                >
                    {text}
                </span>
            ))}
        </div>
    );
};

const followeeList = (ids: UserId[]) => (
    <>
        {ids.map((id) => (
            <div key={id} className="row_container vcentered bottom_spaced">
                <UserLink id={id} classNameArg="max_width_col" />
                {window.user && window.user.id != id && (
                    <ToggleButton
                        offLabel="Follow"
                        onLabel="Unfollow"
                        classNameArg="left_half_spaced right_half_spaced"
                        currState={() => window.user.followees.includes(id)}
                        toggler={async () => {
                            const response = await window.api.call(
                                "toggle_following_user",
                                id,
                            );
                            if (handleError(response)) return false;
                            await window.reloadUser();
                            return true;
                        }}
                    />
                )}
            </div>
        ))}
    </>
);

const daySeconds = 24 * 3600;

const secondsSince = (val: BigInt) =>
    (Number(new Date()) - Number(val) / 1000000) / 1000;

export const FollowButton = ({ id }: { id: UserId }) => {
    const user = window.user;
    return !user || user.id == id ? null : (
        <ToggleButton
            offLabel="Follow"
            onLabel="Unfollow"
            classNameArg="left_half_spaced right_half_spaced"
            currState={() => user.followees.includes(id)}
            toggler={async () => {
                const response = await window.api.call(
                    "toggle_following_user",
                    id,
                );
                if (handleError(response)) return false;
                await window.reloadUser();
                return true;
            }}
        />
    );
};
