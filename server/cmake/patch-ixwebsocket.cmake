# IXWebSocket's PATCH_COMMAND (../CMakeLists.txt), run in its source folder; the same patch as Simplicial's.
# Its Socket (12.1.0, and 13.0.0) is closed by whichever thread's send finds the page gone, while the connection's own
# thread may be about to read it, by its number. The next connection gets that number, and the thread of the one before
# read from it: a new page's request never arrived, nor an answer of paperboatd's. Here close() only shuts the
# connection, and its number is let go with the Socket, when no thread uses it.
# Both threads then find the connection closed at once: each gets a copy of the reason for it, made under its lock, where
# one had a reference to the text that the other may be writing.
# An answer's body can also be sent as it comes, HttpResponse::stream: the library takes only a whole one, and a part of a
# results file may be larger than a server should hold for each page. A send that finds no room waits for the page to
# read, and uses no processor time meanwhile.
function(patched file from to)
  file(READ "${file}" text)
  string(FIND "${text}" "${to}" done)
  if(done EQUAL -1)
    string(FIND "${text}" "${from}" at)
    if(at EQUAL -1)
      message(FATAL_ERROR "${file} is not the one this patch is for (server/cmake/patch-ixwebsocket.cmake)")
    endif()
    string(REPLACE "${from}" "${to}" text "${text}")
    file(WRITE "${file}" "${text}")
  endif()
endfunction()

patched(ixwebsocket/IXSocket.h
"        std::atomic<int> _sockfd;
"
"        std::atomic<int> _sockfd;
        int _shutfd = -1; // closed: let go with this Socket
")
patched(ixwebsocket/IXSocket.cpp
"    Socket::~Socket()
    {
        close();
"
"    Socket::~Socket()
    {
        close();
        if (_shutfd != -1) closeSocket(_shutfd);
")
patched(ixwebsocket/IXSocket.cpp
"        closeSocket(_sockfd);
        _sockfd = -1;
"
"#ifdef _WIN32
        ::shutdown(_sockfd, SD_BOTH);
#else
        ::shutdown(_sockfd, SHUT_RDWR);
#endif
        _shutfd = _sockfd;
        _sockfd = -1;
")
patched(ixwebsocket/IXWebSocketTransport.h
"        const std::string& getCloseReason() const;
"
"        std::string getCloseReason() const;
")
patched(ixwebsocket/IXWebSocketTransport.cpp
"    const std::string& WebSocketTransport::getCloseReason() const
"
"    std::string WebSocketTransport::getCloseReason() const
")
patched(ixwebsocket/IXHttp.h
"        uint64_t downloadSize;

"
"        uint64_t downloadSize;
        // The body sent as it comes, in place of `body`: called with a function that sends one part, and returns false
        // when the page is gone or the server stops. True: that was all of it. Else the connection ends without the
        // body's end, so the page takes no half for the whole.
        std::function<bool(const std::function<bool(const std::string&)>&)> stream;

")
patched(ixwebsocket/IXHttp.h
"        static bool sendResponse(HttpResponsePtr response, std::unique_ptr<Socket>& socket);
"
"        // isStopping: asked while a streamed body is sent
        static bool sendResponse(HttpResponsePtr response,
                                 std::unique_ptr<Socket>& socket,
                                 const CancellationRequest& isStopping = nullptr);
")
patched(ixwebsocket/IXHttp.cpp
"    bool Http::sendResponse(HttpResponsePtr response, std::unique_ptr<Socket>& socket)
"
"    bool Http::sendResponse(HttpResponsePtr response,
                            std::unique_ptr<Socket>& socket,
                            const CancellationRequest& isStopping)
")
patched(ixwebsocket/IXHttp.cpp
[=[        ss << "Content-Length: " << response->body.size() << "\r\n";
]=]
[=[        if (response->stream)
            ss << "Transfer-Encoding: chunked\r\n";
        else
            ss << "Content-Length: " << response->body.size() << "\r\n";
]=])
patched(ixwebsocket/IXHttp.cpp
[=[        return response->body.empty() ? true : socket->writeBytes(response->body, nullptr);
]=]
[=[        if (response->stream)
        {
            bool open = true; // no part follows one that was not sent whole
            const auto send = [&](const std::string& part)
            {
                // an empty chunk would be the body's end: an empty part only asks whether to go on
                if (part.empty()) return open && !(isStopping && isStopping());
                std::stringstream size;
                size << std::hex << part.size() << "\r\n";
                std::string chunk = size.str();
                chunk.reserve(chunk.size() + part.size() + 2);
                chunk.append(part).append("\r\n");
                open = open && socket->writeBytes(chunk, isStopping);
                return open;
            };
            return response->stream(send) && open && socket->writeBytes("0\r\n\r\n", nullptr);
        }

        return response->body.empty() ? true : socket->writeBytes(response->body, nullptr);
]=])
patched(ixwebsocket/IXHttpServer.cpp
"                if (!Http::sendResponse(response, socket))
"
"                if (!Http::sendResponse(response, socket, [this] { return isStopping(); }))
")
patched(ixwebsocket/IXSocketServer.h
"        void stopAcceptingConnections();

"
"        void stopAcceptingConnections();
        bool isStopping() const { return _stop || _stopGc; }

")
patched(ixwebsocket/IXSocket.cpp
"            // There is possibly something to be writen, try again
            else if (ret < 0 && Socket::isWaitNeeded())
            {
                continue;
"
"            // No room: wait for it, and look at isCancellationRequested ten times a second
            else if (ret < 0 && Socket::isWaitNeeded())
            {
                if (poll(false, 100, _sockfd, nullptr) == PollResultType::Error) return false;
                continue;
")
