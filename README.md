# Intelosint
An OSINT platform for conducting threat intelligence
### Background
On August 26th, 2026 the Austrialian Federal Police arrested two members of TeamPCP, a supply-chain hacking ground. This arrest was made possible by a handfull of OPSEC mistakes. TeamPCP was quite vocal on social media which allowed threat researchers to find many Twitter accounts linked to the group. These acounts had Telegram accounts linked, one of which had a matching cat profile picture to a Steam account which had the same name a HackerOne profile. Using this information, the AFP was able to deal a major blow to TeamPCP. 
### Description
Intelosint serves as a place to condense metadata scattered throughout websites, and social media sites in one spot. It is quite common for people to link social media accounts to a telegram or link a telegram in a Twitter account. By organizing all of these linked profiles, the job of a cyber security researcher becomes much easier. The goal is for Intelosint to be used as a tool by cybersecurity researchers who are trying to catch cyber crimanals.
## Features
1. **Add Profiles to a Watchlist**
    * All users of the app will be able to add a profile to a watchlist. This will allow them to follow their activity and track any changes
    * This is implemented via the watchlist table in our database
    * This allows users of our app to easily keep track of personas they are interested in investigating
2. **Sign-in via Email and Password**
    * All users of our application will be required to login via Email and password.
    * This ensures that user activity is saved and linked to the correct person
3. **Admins can upload new data** 
    * Users with elevated permissions, assigned in Supabase, will be able to upload new and more data to the database in order to make sure everything is up to date
4. **Query database**
    * All users will be able to search through the database nodes to find tracked personas.
5. **Upload and Change Profile Picture**
    * All users will be able to upload and change their profile picture.
    * Profile pictures will be stored in a bucket
    * This allows users customization and the ability to express themselves on Intelosint